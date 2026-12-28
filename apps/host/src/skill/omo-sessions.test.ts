import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { processStartedAtMs } from "../resume/process-facts.ts";
import { omoSessionOpen, PROCESS_START_TOLERANCE_MS } from "./omo-sessions.ts";

const currentBootAtMs = (): number => Math.round((Date.now() - uptime() * 1000) / 1000) * 1000;

let root: string;
let agentDir: string;
const stopping: (() => Promise<void>)[] = [];

/** The first line of a stream, stopping at its newline without waiting for the stream to end. */
async function firstLine(
  reader: { read(): Promise<{ readonly value?: Uint8Array | undefined; readonly done: boolean }> },
  text = "",
): Promise<string> {
  if (text.includes("\n")) return text.slice(0, text.indexOf("\n"));
  const { value, done } = await reader.read();
  if (done) return text;
  return firstLine(reader, text + new TextDecoder().decode(value));
}

/** A real child process that stays alive and reports the start time an omo holder record would carry. */
async function liveChild(): Promise<{
  readonly pid: number;
  readonly startedAtMs: number;
  readonly stop: () => Promise<void>;
}> {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      "console.log(String(Math.floor((Date.now() - process.uptime() * 1000) / 1000) * 1000)); setInterval(() => {}, 60000);",
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    child.kill();
    await child.exited.catch(() => undefined);
  };
  stopping.push(stop);
  const reader = child.stdout.getReader();
  const startedAtMs = Number(await firstLine(reader));
  reader.releaseLock();
  expect(Number.isFinite(startedAtMs)).toBe(true);
  return { pid: child.pid, startedAtMs, stop };
}

function writeHolder(name: string, value: unknown, project = "--project--"): string {
  const dir = join(agentDir, "sessions", project, "session-holders", "session-1");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  return path;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dh-omo-sessions-"));
  agentDir = join(root, "agent");
  mkdirSync(agentDir, { recursive: true });
});
afterEach(async () => {
  await Promise.all(stopping.splice(0).map((stop) => stop()));
  rmSync(root, { recursive: true, force: true });
});

describe("an open omo session in an agent directory", () => {
  test("no sessions directory, a malformed record or one missing its identity fields is no session", async () => {
    expect(await omoSessionOpen(agentDir)).toBe(false);
    const child = await liveChild();
    const boot = currentBootAtMs();
    writeHolder("1.json", "{not json");
    writeHolder("2.json", { pid: "not a pid", bootAtMs: boot, processStartedAtMs: child.startedAtMs });
    writeHolder("3.json", { pid: child.pid, bootAtMs: boot });
    writeHolder("4.json", [child.pid, boot, child.startedAtMs]);
    expect(await omoSessionOpen(agentDir)).toBe(false);
  });

  test("a real live child's holder record is an open session, and the record stays as it was", async () => {
    const child = await liveChild();
    const path = writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: currentBootAtMs(),
      processStartedAtMs: child.startedAtMs,
      cwd: "/somewhere",
    });
    const before = readFileSync(path, "utf8");

    expect(await omoSessionOpen(agentDir)).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("a dead pid or a reused pid does not hold the session open", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    const path = writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: boot,
      processStartedAtMs: child.startedAtMs - 60_000,
    });
    expect(await omoSessionOpen(agentDir)).toBe(false);

    const gone = Bun.spawn(["true"]);
    await gone.exited;
    writeFileSync(path, JSON.stringify({ pid: gone.pid, bootAtMs: boot, processStartedAtMs: Date.now() - 3_600_000 }));
    expect(await omoSessionOpen(agentDir)).toBe(false);
  });

  test("a start within 3 s is the same process even when the boot time differs", async () => {
    const child = await liveChild();
    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: currentBootAtMs() + 60_000,
      processStartedAtMs: child.startedAtMs + 2_000,
    });
    expect(await omoSessionOpen(agentDir)).toBe(true);
  });

  test("a living pid whose start time cannot be read counts as open; a dead one does not", async () => {
    const child = await liveChild();
    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: currentBootAtMs(),
      processStartedAtMs: child.startedAtMs,
    });
    const unreadable = { startedAtMs: () => Promise.resolve(undefined) };

    expect(await omoSessionOpen(agentDir, unreadable)).toBe(true);
    await child.stop();
    expect(await omoSessionOpen(agentDir, unreadable)).toBe(false);
  });

  test("a dead holder file is skipped without hiding a live session in another project", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    writeHolder("3999999.json", { pid: 3_999_999, bootAtMs: boot, processStartedAtMs: boot }, "--old--");
    writeHolder(`${child.pid}.json`, { pid: child.pid, bootAtMs: boot, processStartedAtMs: child.startedAtMs });

    expect(await omoSessionOpen(agentDir)).toBe(true);
  });

  test("a clock step of any size still reads the live session as open", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    const start = child.startedAtMs;
    writeHolder(`${child.pid}.json`, { pid: child.pid, bootAtMs: boot, processStartedAtMs: start });

    await Promise.all(
      [5_000, 60_000, -5_000, 200_000].map(async (step) => {
        const probe = {
          bootAtMs: () => Promise.resolve(boot + step),
          startedAtMs: () => Promise.resolve(start + step),
        };
        expect(await omoSessionOpen(agentDir, probe)).toBe(true);
      }),
    );
  });

  test("a clock step that moves only the boot keeps the live session open", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    const start = child.startedAtMs;
    writeHolder(`${child.pid}.json`, { pid: child.pid, bootAtMs: boot, processStartedAtMs: start });

    await Promise.all(
      [121_000, 200_000, 3_600_000, -121_000, -200_000, -3_600_000].map(async (step) => {
        const probe = {
          bootAtMs: () => Promise.resolve(boot + step),
          startedAtMs: () => Promise.resolve(start),
        };
        expect(await omoSessionOpen(agentDir, probe)).toBe(true);
      }),
    );
  });

  test("a pid reused 10 s later is still another process", async () => {
    const child = await liveChild();
    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: currentBootAtMs(),
      processStartedAtMs: child.startedAtMs - 10_000,
    });

    expect(await omoSessionOpen(agentDir)).toBe(false);
  });

  test("a holder record from another boot whose start differs absolutely and relative to boot stays closed", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    const relative = child.startedAtMs - boot;
    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: boot - 3_600_000,
      processStartedAtMs: boot - 3_600_000 + relative + 30_000,
    });

    expect(await omoSessionOpen(agentDir)).toBe(false);
  });

  test("another boot's record with the same absolute or boot-relative start counts open", async () => {
    const child = await liveChild();
    const boot = currentBootAtMs();
    const start = child.startedAtMs;
    writeHolder(`${child.pid}.json`, { pid: child.pid, bootAtMs: boot - 3_600_000, processStartedAtMs: start });
    expect(await omoSessionOpen(agentDir)).toBe(true);

    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: boot - 3_600_000,
      processStartedAtMs: start - 3_600_000,
    });
    expect(await omoSessionOpen(agentDir)).toBe(true);
  });

  test("a start probe that rejects counts a living pid as open", async () => {
    const child = await liveChild();
    writeHolder(`${child.pid}.json`, {
      pid: child.pid,
      bootAtMs: currentBootAtMs(),
      processStartedAtMs: child.startedAtMs,
    });
    const probe = { startedAtMs: () => Promise.reject(new Error("ps refused")) };

    expect(await omoSessionOpen(agentDir, probe)).toBe(true);
  });

  test("the start-time probe agrees with the start time the live holder records", async () => {
    const child = await liveChild();
    const observed = await processStartedAtMs(child.pid);
    expect(observed).toBeNumber();
    expect(Math.abs((observed ?? 0) - child.startedAtMs)).toBeLessThanOrEqual(PROCESS_START_TOLERANCE_MS);
    await child.stop();
    expect(await processStartedAtMs(child.pid)).toBeUndefined();
  });
});
