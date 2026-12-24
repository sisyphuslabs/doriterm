import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fitReply, hcCli, STDERR_LIMIT, STDOUT_LIMIT } from "./hc-cli.ts";
import { MAX_MCP_LINE, toolResult } from "./lines.ts";

const fakeHc = (script: string): string => {
  const path = join(mkdtempSync(join(tmpdir(), "dh-hc-cli-")), "hc");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
};
const lineBytes = (value: unknown): number =>
  Buffer.byteLength(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: toolResult(value, false) })}\n`);

test("any output, escapes and non-ASCII included, is cut to fit one MCP reply line and says so", async () => {
  const run = hcCli({ hc: fakeHc(`awk 'BEGIN { for (i = 0; i < 40000; i++) printf "\\033[31m한글 line %d\\n", i }'`) });
  const result = fitReply(await run(["read", "t1"], { timeoutMs: 30_000, signal: new AbortController().signal }));
  expect(lineBytes(result)).toBeLessThanOrEqual(MAX_MCP_LINE);
  expect(result.truncated).toBe(true);
  expect(result.stdout.length).toBeGreaterThan(1000);
});

test("bounded streaming caps stdout and stderr bytes while draining excess output cleanly", async () => {
  const run = hcCli({
    hc: fakeHc(
      `awk 'BEGIN { for (i = 0; i < 4000; i++) printf "%0100d\\n", i }'\n` +
        `awk 'BEGIN { for (i = 0; i < 600; i++) printf "%0100d\\n", i }' >&2`,
    ),
  });
  const result = await run(["read", "t1"], { timeoutMs: 30_000, signal: new AbortController().signal });
  expect(result.exitCode).toBe(0);
  expect(result.truncated).toBe(true);
  expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(STDOUT_LIMIT);
  expect(Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(STDERR_LIMIT);
});

test("a command that ignores SIGTERM still ends at its deadline", async () => {
  const run = hcCli({ hc: fakeHc(`trap '' TERM; sleep 30`) });
  const started = Date.now();
  const result = await run(["wait", "t1"], { timeoutMs: 300, signal: new AbortController().signal });
  expect(result.timedOut).toBe(true);
  expect(Date.now() - started).toBeLessThan(10_000);
});

test("a child that exits promptly on SIGTERM cancels its SIGKILL grace timer", async () => {
  const signals: (string | number | undefined)[] = [];
  const graceTimers = new Set<ReturnType<typeof setTimeout>>();
  const clearedTimers = new Set<ReturnType<typeof setTimeout>>();
  const originalKill = process.kill;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const graceMs = 2_345;
  process.kill = ((pid: number, signal?: string | number) => {
    signals.push(signal);
    return originalKill.call(process, pid, signal);
  }) as typeof process.kill;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const handle = originalSetTimeout(...args);
    if (args[1] === graceMs) graceTimers.add(handle);
    return handle;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((handle?: ReturnType<typeof setTimeout>) => {
    if (handle !== undefined) clearedTimers.add(handle);
    return originalClearTimeout(handle);
  }) as typeof clearTimeout;
  try {
    const run = hcCli({
      hc: fakeHc(`trap 'exit 0' TERM; while :; do sleep 1; done`),
      killGraceMs: graceMs,
    });
    const result = await run(["wait", "t1"], { timeoutMs: 100, signal: new AbortController().signal });
    expect(result.timedOut).toBe(true);
    expect(signals).toContain("SIGTERM");
    expect(signals).not.toContain("SIGKILL");
    expect(graceTimers.size).toBe(1);
    for (const handle of graceTimers) expect(clearedTimers.has(handle)).toBe(true);
  } finally {
    process.kill = originalKill;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
