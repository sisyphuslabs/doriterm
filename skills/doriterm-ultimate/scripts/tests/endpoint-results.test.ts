import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { rawOf, text } from "../src/json.ts";
import {
  ARTIFACT_CHUNK_BYTES,
  artifactUrl,
  DURABLE_ENVELOPE,
  SETTLED_RETENTION_MS,
} from "../src/bunshin/wire.ts";
import { invokeRequest, line, MACHINE, rig, table } from "./support/endpoint-rig.ts";

// A JSON string of n characters is n + 2 bytes of canonical JSON.
const ofBytes = (size: number): string => "x".repeat(size - 2);

const settledResult = async (size: number) => {
  const parts = rig(table({ work: async () => ofBytes(size) }));
  const { reply } = await parts.dispatch(line(invokeRequest({ waitMs: 1000 })));
  const outcome = rawOf(rawOf(reply)["outcome"]);
  return { parts, result: rawOf(outcome["settled"])["result"] };
};

const read = (sha256: string, offset: number, length: number) =>
  line({ kind: "artifact.read", wire: 1, sha256, offset, length });

describe("the inline boundary", () => {
  test("a result of exactly 65,536 bytes of canonical JSON is kept inline", async () => {
    const { result } = await settledResult(65_536);
    expect(result).toBe(ofBytes(65_536));
  });

  test("a result of 65,537 bytes is an envelope over an artifact of those bytes", async () => {
    const { parts, result } = await settledResult(65_537);
    const body = JSON.stringify(ofBytes(65_537));
    const sha256 = createHash("sha256").update(body).digest("hex");
    expect(result).toEqual({
      bodyArtifact: {
        kind: "artifact",
        sha256,
        size: 65_537,
        url: artifactUrl(MACHINE, sha256),
        envelope: DURABLE_ENVELOPE,
      },
    });
    const file = join(parts.artifacts.dir, sha256);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await Bun.file(file).text()).toBe(body);
  });

  test("the artifact goes with its row when the row is purged", async () => {
    const { parts, result } = await settledResult(65_537);
    const sha256 = text(rawOf(rawOf(result)["bodyArtifact"]), "sha256") ?? "";
    expect(parts.artifacts.has(sha256)).toBe(true);
    parts.time.advance(SETTLED_RETENTION_MS);
    parts.ledger.purge();
    expect(parts.artifacts.has(sha256)).toBe(false);
  });
});

describe("artifact.read", () => {
  test("reads in chunks with eof on the last, and never more than ARTIFACT_CHUNK_BYTES", async () => {
    const parts = rig(table({}));
    const bytes = new Uint8Array(ARTIFACT_CHUNK_BYTES + 10).map((_, at) => at % 251);
    const sha256 = await parts.artifacts.put(bytes);
    const first = rawOf((await parts.dispatch(read(sha256, 0, ARTIFACT_CHUNK_BYTES * 2))).reply);
    expect(first).toMatchObject({ ok: true, size: bytes.length, eof: false });
    expect(Buffer.from(text(first, "base64") ?? "", "base64").length).toBe(ARTIFACT_CHUNK_BYTES);
    const last = rawOf((await parts.dispatch(read(sha256, ARTIFACT_CHUNK_BYTES, 100))).reply);
    expect(last).toMatchObject({ ok: true, eof: true });
    expect([...Buffer.from(text(last, "base64") ?? "", "base64")]).toEqual([
      ...bytes.subarray(ARTIFACT_CHUNK_BYTES),
    ]);
    const past = rawOf((await parts.dispatch(read(sha256, bytes.length + 5, 10))).reply);
    expect(past).toMatchObject({ ok: true, base64: "", eof: true });
  });

  test("an unknown digest is artifact_not_found; a bad one or a negative offset is malformed", async () => {
    const parts = rig(table({}));
    const unknown = (await parts.dispatch(read("0".repeat(64), 0, 10))).reply;
    expect(unknown).toMatchObject({ ok: false, error: { code: "artifact_not_found" } });
    for (const bad of [read("../../etc", 0, 10), read("a".repeat(64), -1, 10)]) {
      const { reply } = await parts.dispatch(bad);
      expect(reply).toMatchObject({ ok: false, error: { code: "malformed_request" } });
    }
  });
});
