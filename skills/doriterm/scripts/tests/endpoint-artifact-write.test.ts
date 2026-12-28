import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { artifactUrl, type Settled } from "../src/bunshin/wire.ts";
import { withArtifactOps } from "../endpoint/artifact-ops.ts";
import { artifactStore } from "../endpoint/artifacts.ts";
import { freshPaths, invokeRequest, line, MACHINE, rig, table } from "./support/endpoint-rig.ts";
import { scratchDir } from "./support/scratch.ts";

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const NEW = new Uint8Array(Buffer.from("new content, checked before it lands"));
const SHA = digest(NEW);

const setup = () => {
  const paths = freshPaths();
  const store = artifactStore(paths.state);
  const inline: unknown[] = [];
  const handlers = table({
    "fs.write": async (args) => {
      inline.push(args);
      return { path: "inline", bytesWritten: 0 };
    },
  });
  const parts = rig(withArtifactOps(handlers, store, MACHINE), paths);
  const dir = scratchDir();
  const target = join(dir, "target.txt");
  writeFileSync(target, "old content");
  const write = async (args: unknown) => {
    const { reply } = await parts.dispatch(
      line(invokeRequest({ op: "fs.write", args, waitMs: 1000 })),
    );
    if (!reply.ok || (reply.kind !== "invoke" && reply.kind !== "result")) return reply;
    return reply.outcome.state === "terminal" ? reply.outcome.settled : reply.outcome;
  };
  return { store, inline, dir, target, write };
};

const reference = (alter: { readonly size?: number; readonly sha256?: string } = {}) => ({
  kind: "artifact",
  sha256: alter.sha256 ?? SHA,
  size: alter.size ?? NEW.length,
  url: artifactUrl(MACHINE, alter.sha256 ?? SHA),
});

describe("fs.write with an artifact reference", () => {
  test("lands the exact bytes the store holds and leaves no staged file beside the target", async () => {
    const { store, dir, target, write } = setup();
    await store.put(NEW);

    const settled = await write({ path: target, artifact: reference() });

    expect(settled).toEqual({ ok: true, result: { path: target, bytesWritten: NEW.length } });
    expect(digest(readFileSync(target))).toBe(SHA);
    expect(readdirSync(dir)).toEqual(["target.txt"]);
  });

  // ulimit -f stands in for a full disk: the write fails partway either way.
  test("a write that fails partway leaves no staged file", () => {
    const dir = scratchDir();
    const target = join(dir, "target.bin");
    const module = join(import.meta.dir, "..", "endpoint", "artifact-write.ts");
    const program = `process.on("SIGXFSZ", () => {});
      const { atomicWrite } = await import(${JSON.stringify(module)});
      try { atomicWrite(${JSON.stringify(target)}, new Uint8Array(1 << 20), false); }
      catch (error) { console.log(error.code); }`;

    const ran = Bun.spawnSync([
      "sh",
      "-c",
      'ulimit -f 100; exec "$0" -e "$1"',
      process.execPath,
      program,
    ]);

    expect(ran.stdout.toString().trim()).toBe("EFBIG");
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a wrong size, an unknown hash or bytes that no longer match leave the old file", async () => {
    const { store, target, write } = setup();
    await store.put(NEW);
    const unknown = "f".repeat(64);
    const wrongSize = await write({ path: target, artifact: reference({ size: NEW.length + 1 }) });
    const missing = await write({ path: target, artifact: reference({ sha256: unknown }) });
    writeFileSync(join(store.dir, SHA), "tampered bytes of another length");
    const tampered = await write({ path: target, artifact: reference({ size: 32 }) });

    const failure = (message: string): Settled => ({
      ok: false,
      error: {
        code: "invocation_failed",
        name: "FsInvokeError",
        message: `artifact_offload_failed: ${message}`,
        data: { code: "artifact_offload_failed" },
      },
    });
    expect(wrongSize).toMatchObject(
      failure(`artifact size mismatch: expected ${NEW.length + 1}, received ${NEW.length}`),
    );
    expect(missing).toMatchObject(failure(`artifact not found: ${unknown}`));
    expect(tampered).toMatchObject(
      failure(
        `artifact digest mismatch: expected ${SHA}, received ${digest(readFileSync(join(store.dir, SHA)))}`,
      ),
    );
    expect(readFileSync(target, "utf8")).toBe("old content");
  });

  test("a reference to another machine's store or a malformed one is refused as bunshin refuses it", async () => {
    const { store, target, write } = setup();
    await store.put(NEW);

    const elsewhere = await write({
      path: target,
      artifact: { ...reference(), url: artifactUrl("other", SHA) },
    });
    const malformed = await write({ path: target, artifact: { sha256: SHA, size: 1 } });

    expect(elsewhere).toMatchObject({
      ok: false,
      error: { data: { code: "artifact_offload_failed" } },
    });
    expect(malformed).toMatchObject({
      ok: false,
      error: { message: "fs.write args.artifact is malformed", data: { code: "malformed_input" } },
    });
    expect(readFileSync(target, "utf8")).toBe("old content");
  });

  test("a final link is refused, and a missing folder is made only with create_parent_dirs", async () => {
    const { store, dir, target, write } = setup();
    await store.put(NEW);
    const link = join(dir, "link");
    symlinkSync(target, link);
    const deep = join(dir, "a", "b", "file");

    const throughLink = await write({ path: link, artifact: reference() });
    const noParents = await write({ path: deep, artifact: reference() });
    const parents = await write({ path: deep, artifact: reference(), create_parent_dirs: true });

    expect(throughLink).toMatchObject({
      ok: false,
      error: { data: { code: "unsupported_path_kind" } },
    });
    expect(noParents).toMatchObject({ ok: false, error: { data: { code: "io_error" } } });
    expect(parents).toMatchObject({ ok: true });
    expect([readFileSync(target, "utf8"), digest(readFileSync(deep))]).toEqual([
      "old content",
      SHA,
    ]);
  });

  test("fs.write with bytes keeps its own handler", async () => {
    const { inline, target, write } = setup();

    const settled = await write({ path: target, bytes: "aGk=" });

    expect(settled).toEqual({ ok: true, result: { path: "inline", bytesWritten: 0 } });
    expect(inline).toEqual([{ path: target, bytes: "aGk=" }]);
  });
});
