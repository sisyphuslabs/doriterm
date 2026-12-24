import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uploadArtifact } from "../src/bunshin/artifact-upload.ts";
import type { EndpointTransport } from "../src/bunshin/endpoint-transport.ts";
import { ARTIFACT_CHUNK_BYTES, SETTLED_RETENTION_MS, WIRE_VERSION } from "../src/bunshin/wire.ts";
import { artifactStore } from "../endpoint/artifacts.ts";
import { freshPaths, line, rig, table } from "./support/endpoint-rig.ts";

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const BYTES = new TextEncoder().encode("hello artifact store");
const SHA = digest(BYTES);

const put = (shape: {
  readonly offset: number;
  readonly bytes: Uint8Array;
  readonly final: boolean;
  readonly size?: number;
  readonly sha256?: string;
}) =>
  line({
    kind: "artifact.put",
    wire: WIRE_VERSION,
    sha256: shape.sha256 ?? SHA,
    size: shape.size ?? BYTES.length,
    offset: shape.offset,
    base64: Buffer.from(shape.bytes).toString("base64"),
    final: shape.final,
  });

const leftovers = (parts: ReturnType<typeof rig>): string[] =>
  existsSync(parts.artifacts.dir)
    ? readdirSync(parts.artifacts.dir).filter((name) => name.startsWith("."))
    : [];

describe("artifact.put", () => {
  test("chunks in order become one artifact, readable only once the final chunk verified it", async () => {
    const parts = rig(table({}));

    const first = await parts.dispatch(
      put({ offset: 0, bytes: BYTES.subarray(0, 5), final: false }),
    );
    const early = parts.artifacts.has(SHA);
    const last = await parts.dispatch(put({ offset: 5, bytes: BYTES.subarray(5), final: true }));
    const read = await parts.dispatch(
      line({ kind: "artifact.read", wire: WIRE_VERSION, sha256: SHA, offset: 0, length: 1024 }),
    );

    expect(first.reply).toEqual({ ok: true, kind: "artifact.put", received: 5, stored: false });
    expect(early).toBe(false);
    expect(last.reply).toEqual({
      ok: true,
      kind: "artifact.put",
      received: BYTES.length,
      stored: true,
    });
    expect(read.reply).toMatchObject({ ok: true, base64: Buffer.from(BYTES).toString("base64") });
    expect(leftovers(parts)).toEqual([]);
  });

  test("a final chunk that leaves the upload short of its size stores nothing and drops it", async () => {
    const parts = rig(table({}));

    const { reply } = await parts.dispatch(
      put({ offset: 0, bytes: BYTES.subarray(0, 4), final: true }),
    );

    expect(reply).toEqual({
      ok: false,
      error: {
        code: "artifact_mismatch",
        message: `artifact size mismatch: expected ${BYTES.length}, received 4`,
      },
    });
    expect([parts.artifacts.has(SHA), leftovers(parts)]).toEqual([false, []]);
  });

  test("bytes whose SHA-256 is not the one named store nothing and drop the upload", async () => {
    const parts = rig(table({}));
    const claimed = "0".repeat(64);

    const { reply } = await parts.dispatch(
      put({ offset: 0, bytes: BYTES, final: true, sha256: claimed }),
    );

    expect(reply).toEqual({
      ok: false,
      error: {
        code: "artifact_mismatch",
        message: `artifact digest mismatch: expected ${claimed}, received ${SHA}`,
      },
    });
    expect([parts.artifacts.has(claimed), parts.artifacts.has(SHA), leftovers(parts)]).toEqual([
      false,
      false,
      [],
    ]);
  });

  test("uploads of the same bytes at once all store them", async () => {
    const parts = rig(table({}));
    const bytes = new Uint8Array(2 * ARTIFACT_CHUNK_BYTES + 1).fill(7);
    const transport: EndpointTransport = async (request) =>
      (await parts.dispatch(line(request))).reply;

    const refs = await Promise.all([1, 2, 3].map(() => uploadArtifact(transport, "m1", bytes)));

    expect(refs.map((ref) => ref.sha256)).toEqual(Array.from({ length: 3 }, () => digest(bytes)));
    expect(parts.artifacts.sizeOf(digest(bytes))).toBe(bytes.length);
    expect(leftovers(parts)).toEqual([]);
  });

  test("a chunk sent again after its reply was lost is taken", async () => {
    const parts = rig(table({}));
    await parts.dispatch(put({ offset: 0, bytes: BYTES.subarray(0, 5), final: false }));
    const middle = put({ offset: 5, bytes: BYTES.subarray(5, 9), final: false });
    await parts.dispatch(middle);

    const again = await parts.dispatch(middle);
    const last = await parts.dispatch(put({ offset: 9, bytes: BYTES.subarray(9), final: true }));

    expect(again.reply).toMatchObject({ ok: true, received: 9, stored: false });
    expect(last.reply).toMatchObject({ ok: true, stored: true });
  });

  test("a chunk past what the upload holds is refused and changes nothing", async () => {
    const parts = rig(table({}));

    const cold = await parts.dispatch(put({ offset: 3, bytes: BYTES.subarray(3), final: true }));
    await parts.dispatch(put({ offset: 0, bytes: BYTES.subarray(0, 5), final: false }));
    const skipped = await parts.dispatch(put({ offset: 9, bytes: BYTES.subarray(9), final: true }));
    const resumed = await parts.dispatch(put({ offset: 5, bytes: BYTES.subarray(5), final: true }));

    expect(cold.reply).toMatchObject({ ok: false, error: { code: "artifact_offset" } });
    expect(skipped.reply).toEqual({
      ok: false,
      error: {
        code: "artifact_offset",
        message: "artifact.put chunk at offset 9, but the upload holds 5 bytes",
      },
    });
    expect(resumed.reply).toMatchObject({ ok: true, stored: true });
  });

  test("an artifact the store already holds is stored at the first chunk", async () => {
    const parts = rig(table({}));
    await parts.artifacts.put(BYTES);

    const { reply } = await parts.dispatch(
      put({ offset: 0, bytes: BYTES.subarray(0, 1), final: false }),
    );

    expect(reply).toEqual({ ok: true, kind: "artifact.put", received: BYTES.length, stored: true });
  });

  test("a bad sha256 or a missing final flag is a malformed request", async () => {
    const parts = rig(table({}));
    const good = JSON.parse(put({ offset: 0, bytes: BYTES, final: true }));

    for (const bad of [
      { ...good, sha256: "ABC" },
      { ...good, final: undefined },
      { ...good, base64: 5 },
    ]) {
      const { reply } = await parts.dispatch(line(bad));
      expect(reply).toMatchObject({ ok: false, error: { code: "malformed_request" } });
    }
  });
});

test.skipIf(!existsSync("/dev/full"))(
  "an upload the disk has no room for leaves no file",
  async () => {
    const parts = rig(table({}));
    // Every write to /dev/full is refused as on a full disk.
    const upload = parts.artifacts.uploadPath(SHA);
    symlinkSync("/dev/full", upload);

    await parts.dispatch(put({ offset: 0, bytes: BYTES, final: true })).catch(() => undefined);

    expect(leftovers(parts)).toEqual([]);
  },
);

describe("the store's sweep", () => {
  test("removes what nothing placed for a day, an unfinished upload too, and keeps the rest", async () => {
    const now = 1_800_000_000_000;
    const paths = freshPaths();
    const store = artifactStore(paths.state, () => now);
    const fresh = await store.put(BYTES);
    const stale = await store.put(new TextEncoder().encode("old"));
    const upload = store.uploadPath("1".repeat(64));
    writeFileSync(upload, "half");
    const old = new Date(now - SETTLED_RETENTION_MS - 1);
    utimesSync(join(store.dir, stale), old, old);
    utimesSync(upload, old, old);

    store.sweep();

    expect([store.has(fresh), store.has(stale), existsSync(upload)]).toEqual([true, false, false]);
  });
});
