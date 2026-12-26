import { afterAll, beforeAll } from "bun:test";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { stopLeftoverCoresNamed } from "./hc-session.ts";
import { recordLeft, RUN_DIR, RUN_MARK, type RunProcess, stopRunProcesses, type TestRun } from "./run-cores.ts";
import { makeRunDir, reapDeadRuns } from "./run-dir.ts";
import { moveHome } from "./scratch-home.ts";

// Direct `bun test` needs the same ownership boundary as the wrapper, even under a short custom TMPDIR (#1433).
// A nested suite gets its own mark: its sweep must never stop the outer suite.
const direct = process.env[RUN_DIR] === undefined && process.platform !== "win32";
const originalTmp = process.env["TMPDIR"];
const originalMark = process.env[RUN_MARK];
let ownRun: TestRun | undefined;

function startRound(): void {
  if (!direct || ownRun !== undefined) return;
  ownRun = { mark: crypto.randomUUID(), dir: makeRunDir("dh-tmp-") };
  process.env[RUN_MARK] = ownRun.mark;
  process.env[RUN_DIR] = ownRun.dir;
  process.env["TMPDIR"] = ownRun.dir;
}
// Windows has no run dir, so its scratch home gets a folder of its own.
const homeOnly = process.env[RUN_DIR] === undefined ? makeRunDir("dh-home-") : undefined;
moveHome(join(process.env[RUN_DIR] ?? homeOnly ?? "", "home"));

// Establish ownership before loading the first file. Bun reuses this preload for --rerun-each
// but repeats its hooks, so the next round needs a new directory after the previous teardown.
startRound();
if (ownRun !== undefined) await reapDeadRuns(dirname(ownRun.dir));
beforeAll(startRound);

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

// Preloaded by bunfig.toml, so it runs once every test file has: a scratch herdr core still serving then would
// outlive the run, detached from it, so the run fails after stopping it. Under `bun run test` it also records what the
// suite leaves running, for the runner to wait for and stop (see recordLeft).
afterAll(async () => {
  let processesLeft: RunProcess[] = [];
  try {
    const leftover = await stopLeftoverCoresNamed();
    if (leftover.length > 0) {
      throw new Error(`herdr-core outlived the test that started it (now stopped): ${leftover.join(", ")}`);
    }
  } finally {
    try {
      const dir = process.env[RUN_DIR];
      if (dir !== undefined) await recordLeft(dir);
    } finally {
      if (homeOnly !== undefined) rmSync(homeOnly, { recursive: true, force: true });
      if (ownRun !== undefined) {
        const run = ownRun;
        try {
          processesLeft = await stopRunProcesses(run);
          rmSync(run.dir, { recursive: true, force: true });
        } finally {
          ownRun = undefined;
          delete process.env[RUN_DIR];
          restore(RUN_MARK, originalMark);
          restore("TMPDIR", originalTmp);
        }
      }
    }
  }
  if (processesLeft.length > 0) {
    throw new Error(
      `processes outlived the test run (now stopped): ${processesLeft.length}\n` +
        processesLeft.map((child) => `  pid ${child.pid}: ${child.command} (${child.where})`).join("\n"),
    );
  }
}, 60_000);
