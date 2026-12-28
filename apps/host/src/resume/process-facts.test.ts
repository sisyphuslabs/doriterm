import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { descends, processFacts, processRunning, processStartedAtMs, processStarts } from "./process-facts.ts";

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "resume-facts-")));
const children: { kill(): void }[] = [];
afterAll(() => {
  for (const child of children) child.kill();
  rmSync(scratch, { recursive: true, force: true });
});

/** A shell in `cwd` that starts a sleeping child, and both pids once the child is up. */
async function family(cwd: string): Promise<{ readonly parent: number; readonly child: number }> {
  const shell = Bun.spawn(["sh", "-c", "sleep 600 & echo $!; wait"], { cwd, stdout: "pipe" });
  children.push(shell);
  const reader = shell.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  const child = Number(new TextDecoder().decode(value).trim());
  children.push({ kill: () => process.kill(child) });
  return { parent: shell.pid, child };
}

describe("platform start and liveness probes when a command cannot start", () => {
  test("processStartedAtMs answers undefined when ps or powershell cannot be started", async () => {
    const missing = join(scratch, "no-such-command");
    expect(await processStartedAtMs(process.pid, "darwin", { ps: missing })).toBeUndefined();
    expect(await processStartedAtMs(process.pid, "win32", { powershell: missing })).toBeUndefined();
  });

  test.skipIf(process.platform === "win32")(
    "processRunning reads ps's state, exit code and empty output, and a ps that cannot start reads as running",
    async () => {
      const gone = Bun.spawn(["true"]);
      await gone.exited;
      const script = (name: string, body: string): string => {
        const path = join(scratch, name);
        writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        return path;
      };
      expect(await processRunning(process.pid, "darwin")).toBe(true);
      expect(await processRunning(gone.pid, "darwin")).toBe(false);
      expect(await processRunning(process.pid, "darwin", { ps: script("ps-zombie", "echo Z") })).toBe(false);
      expect(await processRunning(process.pid, "darwin", { ps: script("ps-exit", "echo S; exit 1") })).toBe(false);
      expect(await processRunning(process.pid, "darwin", { ps: script("ps-empty", "exit 0") })).toBe(false);
      expect(await processRunning(process.pid, "darwin", { ps: join(scratch, "no-such-ps") })).toBe(true);
    },
  );
});

describe.skipIf(process.platform === "win32")("processFacts", () => {
  test("reads a live process's user, parent, start and working directory", async () => {
    const { parent, child } = await family(scratch);
    const facts = await processFacts(child);
    expect(facts).toMatchObject({ uid: process.getuid?.(), ppid: parent, cwd: scratch });
    expect(facts?.started).toEqual(expect.any(String));
    expect((await processFacts(child))?.started).toBe(facts?.started ?? "");
  });

  test("a process that has exited has no facts", async () => {
    const gone = Bun.spawn(["true"]);
    await gone.exited;
    expect(await processFacts(gone.pid)).toBeUndefined();
  });

  test("descends answers for the process itself, its descendants, and nothing else", async () => {
    const { parent, child } = await family(scratch);
    expect(await descends(child, parent)).toBe(true);
    expect(await descends(parent, parent)).toBe(true);
    expect(await descends(parent, child)).toBe(false);
    expect(await descends(process.pid, parent)).toBe(false);
  });

  test("cwd: false skips cwd resolution while keeping uid, ppid and started identical", async () => {
    const { parent, child } = await family(scratch);
    const full = await processFacts(child);
    const slim = await processFacts(child, { cwd: false });
    expect(slim).toEqual({ uid: process.getuid?.() ?? -1, ppid: parent, started: full?.started ?? "", cwd: undefined });
  });

  test("processStarts batches live pids with identical start stamps, omits exited pids, and survives out-of-range pids", async () => {
    const { parent, child } = await family(scratch);
    const gone = Bun.spawn(["true"]);
    await gone.exited;
    const [parentFacts, childFacts] = await Promise.all([
      processFacts(parent, { cwd: false }),
      processFacts(child, { cwd: false }),
    ]);

    expect(await processStarts([])).toEqual(new Map());

    const batch = await processStarts([parent, child, gone.pid, parent]);
    expect(batch.get(parent)).toBe(parentFacts?.started);
    expect(batch.get(child)).toBe(childFacts?.started);
    expect(batch.has(gone.pid)).toBe(false);

    const withInvalid = await processStarts([child, 100_000_000, -1, 0]);
    expect(withInvalid.get(child)).toBe(childFacts?.started);
    expect(withInvalid.size).toBe(1);
  });

  test("descends asks factsOf with cwd: false at every ancestor step", async () => {
    const calls: Array<{ pid: number; cwd: boolean | undefined }> = [];
    const seen = await descends(102, 100, (pid, options) => {
      calls.push({ pid, cwd: options?.cwd });
      const table: Record<number, number> = { 102: 101, 101: 100 };
      const ppid = table[pid];
      return Promise.resolve(ppid === undefined ? undefined : { uid: 1000, ppid, started: `s${pid}`, cwd: undefined });
    });
    expect(seen).toBe(true);
    expect(calls).toEqual([
      { pid: 102, cwd: false },
      { pid: 101, cwd: false },
    ]);
  });
});
