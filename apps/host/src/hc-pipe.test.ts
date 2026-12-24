import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HcPipe } from "./hc-pipe.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes an executable shim that runs Bun on `body` when invoked as `<shim> connect ...`. */
function makeFakeHc(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "hc-pipe-unit-"));
  dirs.push(dir);
  const script = join(dir, "fake-hc.mjs");
  writeFileSync(script, body);
  const wrapper = join(dir, "fake-hc");
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(wrapper, 0o755);
  return wrapper;
}

describe("HcPipe stdout pump", () => {
  test("pumps thousands of stdout chunks sequentially and flushes the tail on EOF", async () => {
    const lineCount = 4_000;
    const hc = makeFakeHc(`
      for (let i = 0; i < ${lineCount}; i += 1) {
        process.stdout.write("line-" + i + "\\n");
      }
    `);
    const logs: string[] = [];
    const chunks: Uint8Array[] = [];
    const closed = Promise.withResolvers<void>();
    const pipe = new HcPipe({ hc, log: (line) => logs.push(line), maxOutputBytes: 1_024 });
    pipe.onClose(() => closed.resolve());
    pipe.onData(async (bytes) => {
      chunks.push(bytes.slice());
      await Promise.resolve();
    });

    expect(await pipe.exited).toBe(0);
    await closed.promise;
    expect(logs).toEqual([]);

    const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const joined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const lines = new TextDecoder().decode(joined).trimEnd().split("\n");
    expect(lines).toHaveLength(lineCount);
    expect(lines[0]).toBe("line-0");
    expect(lines[lineCount - 1]).toBe(`line-${lineCount - 1}`);
  });
});
