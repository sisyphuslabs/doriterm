// The test gate: `bun tools/test-clean.ts [test path ...]` (default ./tests). It runs the tests with
// TMPDIR, HOME, the XDG dirs and the socket root inside private folders, and fails when, after the
// run, exactly these hold:
//   - a file or folder is left in one of those private folders;
//   - a process is alive in the run's own process group, or in a group a test registered
//     (tests/support/scratch.ts startGroup);
//   - a process is alive in the run's session (the runner leads its own session, and a `set -m`
//     background child keeps that session while taking a new group); a session listing that
//     cannot run fails the gate (tools/process-sessions.ts).
// It does not look at /tmp or the whole process table: the host is shared with other sessions,
// and a before/after snapshot would blame this run for what they do. Lint stands in for that:
// tests may not name /tmp, /private/tmp or /var/tmp, nor detach a process outside startGroup
// (lint/oxlint-plugin/test-hygiene.js).
// A leftover is reported, never killed: the gate cannot prove a pid is still the one a test
// started. Ctrl-C or SIGTERM on the gate is passed on to the run's group, and the gate's own
// folders are removed on every way out.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inSession } from "./process-sessions.ts";

const ledger = mkdtempSync(join(tmpdir(), "doriterm-test-gate-"));
const sockets = mkdtempSync("/tmp/dtg-");
const places = { temp: join(ledger, "tmp"), home: join(ledger, "home"), sockets };
const pgids = join(ledger, "pgids");
mkdirSync(places.temp);
mkdirSync(places.home);

const groupAlive = (pgid: number): boolean => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};

const signalGroup = (pgid: number, signal: NodeJS.Signals): void => {
  if (pgid <= 1) return;
  try {
    process.kill(-pgid, signal);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ESRCH") throw error;
  }
};
let interrupted: NodeJS.Signals | undefined;
let runner = 0;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    interrupted = signal;
    signalGroup(runner, signal);
  });
}

const targets = process.argv.slice(2);
const startTests = () =>
  Bun.spawn(
    ["bun", "test", ...(targets.length > 0 ? targets : ["./tests"]), "--timeout", "10000"],
    {
      env: {
        ...process.env,
        TMPDIR: places.temp,
        HOME: places.home,
        XDG_CONFIG_HOME: join(places.home, ".config"),
        XDG_STATE_HOME: join(places.home, ".local", "state"),
        XDG_RUNTIME_DIR: join(places.home, ".run"),
        DORITERM_TEST_SOCKETS: places.sockets,
        DORITERM_TEST_PGIDS: pgids,
        // Bun keeps its own transpiler cache under HOME; that is the runtime's file, not a test's.
        BUN_RUNTIME_TRANSPILER_CACHE_PATH:
          process.env["BUN_RUNTIME_TRANSPILER_CACHE_PATH"] ?? join(ledger, "bun-transpiler"),
      },
      stdio: ["ignore", "inherit", "inherit"],
      // Its own process group, so a child a test started without detaching is still findable.
      detached: true,
    },
  );

const leftovers = async (runnerGroup: number): Promise<string[]> => {
  const sessionLeft = await inSession(runnerGroup);
  const reported = await Bun.file(pgids)
    .text()
    .then((text) =>
      text
        .split("\n")
        .filter((line) => line !== "")
        .map(Number),
    )
    .catch(() => []);
  return [
    ...Object.entries(places).flatMap(([name, dir]) =>
      readdirSync(dir, { recursive: true }).map((entry) => `${name}: ${join(dir, String(entry))}`),
    ),
    ...(groupAlive(runnerGroup)
      ? [`a process the test run started is still alive (group ${runnerGroup})`]
      : []),
    ...reported
      .filter(groupAlive)
      .map((pgid) => `a process group a test started is still alive (group ${pgid})`),
    ...sessionLeft.map((pid) => `a process is still alive in the test run's session (pid ${pid})`),
  ];
};

let code = 1;
let left: string[] = [];
try {
  const tests = startTests();
  runner = tests.pid;
  if (interrupted !== undefined) signalGroup(runner, interrupted);
  code = await tests.exited;
  left = await leftovers(runner);
} finally {
  rmSync(ledger, { recursive: true, force: true });
  rmSync(sockets, { recursive: true, force: true });
}
if (interrupted !== undefined) code = code === 0 ? 130 : code;

if (left.length > 0) {
  console.error(`the test run left ${left.length} thing(s) behind:\n${left.join("\n")}`);
  process.exit(1);
}
process.exit(code);
