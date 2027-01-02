import { heapStats } from "bun:jsc";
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

/** Promises alive now: a pump that awaits itself keeps one for every chunk until the stream ends. */
function livePromises(): number {
  Bun.gc(true);
  return heapStats().objectTypeCounts["Promise"] ?? 0;
}

describe.skipIf(process.platform === "win32")("HcPipe stdout pump", () => {
  test("hands on thousands of reads in order, and keeps no promise per read while the stream goes on", async () => {
    const lineCount = 4_000;
    // Each line is a read of its own; then the stream stays open until the pipe is closed.
    const hc = makeFakeHc(`
      import { writeSync } from "node:fs";
      for (let i = 0; i < ${lineCount}; i += 1) {
        writeSync(1, "line-" + i + "\\n");
        await new Promise((resolve) => setImmediate(resolve));
      }
      for await (const _ of process.stdin);
    `);
    const logs: string[] = [];
    const last = `line-${lineCount - 1}\n`;
    let text = "";
    const all = Promise.withResolvers<void>();
    const pipe = new HcPipe({ hc, log: (line) => logs.push(line), maxOutputBytes: 1_024 });
    const before = livePromises();
    const decoder = new TextDecoder();
    pipe.onData(async (bytes) => {
      text += decoder.decode(bytes, { stream: true });
      await Promise.resolve();
      if (text.endsWith(last)) all.resolve();
    });
    await all.promise;
    expect(livePromises() - before).toBeLessThan(500);
    expect(text).toBe(Array.from({ length: lineCount }, (_, i) => `line-${i}\n`).join(""));
    pipe.close();
    expect(await pipe.exited).toBe(0);
    expect(logs).toEqual([]);
  });

  test("hands on the tail when the stream ends", async () => {
    const hc = makeFakeHc(`process.stdout.write("a".repeat(3000) + "end");`);
    let text = "";
    const closed = Promise.withResolvers<void>();
    const pipe = new HcPipe({ hc, log: () => undefined, maxOutputBytes: 1_024 });
    pipe.onClose(() => closed.resolve());
    pipe.onData((bytes) => {
      text += new TextDecoder().decode(bytes);
    });
    await closed.promise;
    expect(text).toBe(`${"a".repeat(3000)}end`);
  });
});
