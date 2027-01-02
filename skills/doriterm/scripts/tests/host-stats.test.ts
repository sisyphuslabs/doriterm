import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { availableParallelism, totalmem } from "node:os";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { hasCode } from "../src/errors.ts";
import { toBase64 } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { fakeCore } from "./support/fake-core.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

// What the stats script printed on a macOS machine of the fleet (2026-11-26).
const DARWIN = [
  "diskTotalKb=1948404040",
  "diskAvailKb=296439744",
  "containers=1",
  "bun=1.5.0",
  "omo=omo 5.1.83 (engine: senpi 2026.11.23)",
  "os=Darwin",
  "cores=18",
  "load1=9.30",
  "memTotalKb=134217728",
  "memAvailKb=75412048",
  "",
].join("\n");

const boxAnswering = (stdout: string, reply: { readonly timed_out?: boolean } = {}) => {
  const core = fakeCore({
    machines: [{ name: "mac", state: "connected" }],
    exec: () => ({ code: 0, stdout: toBase64(stdout), stderr: "", ms: 4, ...reply }),
  });
  return connect({ rpc: core.rpc }).machines.get("mac");
};

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => error,
  );

describe("box.stats", () => {
  test("on this machine it reports what the operating system reports", async () => {
    const core = localCore();
    const box = await connect({ rpc: core.rpc }).machines.get("box");

    const stats = await box.stats();

    expect(stats.os).toBe(process.platform === "darwin" ? "Darwin" : "Linux");
    expect(stats.cores).toBe(availableParallelism());
    expect(Math.abs(stats.memory.totalBytes - totalmem())).toBeLessThan(64 * 1024 * 1024);
    expect(stats.disk.availableBytes).toBeLessThanOrEqual(stats.disk.totalBytes);
    expect(stats.bun).toBe(Bun.version);
  });

  test.each([
    ["never answers", "exec tail -f /dev/null"],
    ["ignores the signal to end", "trap '' TERM; while :; do tail -f /dev/null; done"],
    ["is a script whose child goes on", "tail -f /dev/null & wait"],
  ])("a docker that %s leaves only containers undefined", async (_, docker) => {
    const core = localCore();
    const bin = scratchDir();
    // This sleep ends at once, so the probe's limit is up while docker still runs.
    await Promise.all(
      Object.entries({ docker, sleep: "exit 0" }).map(([name, body]) =>
        writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }),
      ),
    );
    const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}` };
    const rpc: Rpc = (method, params = {}) => core.rpc(method, { ...params, env });

    const stats = await (await connect({ rpc }).machines.get("box")).stats();

    expect(stats.containers).toBeUndefined();
    expect(stats.cores).toBe(availableParallelism());
  });

  test("a macOS answer becomes bytes, a load per core and the versions", async () => {
    const box = await boxAnswering(DARWIN);

    expect(await box.stats()).toEqual({
      os: "Darwin",
      cores: 18,
      load1: 9.3,
      loadPerCore: 0.52,
      memory: { totalBytes: 134217728 * 1024, availableBytes: 75412048 * 1024 },
      disk: { totalBytes: 1948404040 * 1024, availableBytes: 296439744 * 1024 },
      containers: 1,
      bun: "1.5.0",
      omo: "omo 5.1.83 (engine: senpi 2026.11.23)",
    });
  });

  test("a machine without docker, bun or omo reports them as undefined, not as zero", async () => {
    const bare = DARWIN.split("\n")
      .filter((line) => !/^(containers|bun|omo)=/.test(line))
      .join("\n");

    const stats = await (await boxAnswering(bare)).stats();

    expect([stats.containers, stats.bun, stats.omo]).toEqual([undefined, undefined, undefined]);
  });

  test("an answer that timed out, lacks a number or has an empty value is bad_reply, never a row of NaN", async () => {
    const late = await failureOf((await boxAnswering(DARWIN, { timed_out: true })).stats());
    const short = await failureOf((await boxAnswering("os=Linux\ncores=4\n")).stats());
    const blank = await failureOf(
      (await boxAnswering(DARWIN.replace("load1=9.30", "load1="))).stats(),
    );

    expect(hasCode(late, "bad_reply")).toBe(true);
    expect(hasCode(short, "bad_reply")).toBe(true);
    expect(String(short)).toContain("load1");
    expect(hasCode(blank, "bad_reply")).toBe(true);
    expect(String(blank)).toContain("load1");
  });
});
