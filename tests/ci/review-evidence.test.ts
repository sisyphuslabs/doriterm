import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// scripts/ci/review-evidence.mjs checks every TLA-ts model in one child, one after another, with a time limit per
// model. These tests run the real script against a stand-in for TLA-ts (fixtures/review-evidence/fake-tla.mjs) and check
// that a model which hangs, crashes, writes a stray protocol line or keeps its child alive costs only that model, that
// the models behind it run in a fresh child, and that every run ends with no child of it left alive.

const SCRIPT = join(import.meta.dir, "..", "..", "scripts", "ci", "review-evidence.mjs");
const FIXTURES = join(import.meta.dir, "fixtures", "review-evidence");
// Both limits keep a run that never ends inside bun's five seconds per test, so it fails with a message instead.
const RUN_LIMIT_MS = 3_500;
const GONE_LIMIT_MS = 1_000;
const nothing = () => {};

type Model = {
  readonly id: string;
  readonly behavior?: string;
  readonly timeoutMs?: number | undefined;
  readonly checkDeadlock?: boolean | undefined;
};
type Outcome = {
  readonly id: string;
  readonly status: string;
  readonly error?: string;
  readonly violation?: { readonly name: string; readonly trace: readonly { readonly action: string }[] };
};
type Run = {
  readonly code: number;
  readonly statuses: Readonly<Record<string, string>>;
  readonly outcome: (id: string) => Outcome | undefined;
  readonly checksByChild: readonly (readonly string[])[];
};

let cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.map((cleanup) => cleanup()));
  cleanups = [];
});

async function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** A socket the stand-in's processes connect to; a connection closes when its process is gone. */
async function observe(path: string) {
  const sockets: Socket[] = [];
  const closes: Promise<void>[] = [];
  let arrived = nothing;
  const server = createServer((socket) => {
    sockets.push(socket);
    closes.push(new Promise((resolve) => socket.once("close", () => resolve())));
    socket.resume();
    arrived();
  });
  await new Promise<void>((resolve) => server.listen(path, () => resolve()));
  const arrivals = (count: number) =>
    new Promise<void>((resolve) => {
      arrived = () => {
        if (closes.length >= count) resolve();
      };
      arrived();
    });
  return {
    arrivals,
    gone: async (count: number) => {
      await arrivals(count);
      await Promise.all(closes);
    },
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function readLog(path: string) {
  const entries = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split(" "));
  const imports = entries.filter(([kind]) => kind === "import").map(([, pid]) => pid);
  return {
    checksByChild: imports.map((pid) =>
      entries.filter(([kind, by]) => kind === "check" && by === pid).map(([, , spec]) => spec ?? ""),
    ),
    connected: entries.filter(([kind]) => kind === "connected").length,
    holders: entries.filter(([kind]) => kind === "holder").length,
  };
}

async function runEvidence(
  models: readonly Model[],
  tlaModule = join(FIXTURES, "fake-tla.mjs"),
  runtime = "node",
): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "rev-"));
  const log = join(dir, "children.log");
  const childSocket = join(dir, "c.sock");
  const holderSocket = join(dir, "h.sock");
  writeFileSync(log, "");
  for (const { id, behavior } of models) {
    if (behavior !== undefined) writeFileSync(join(dir, `${id}.tla.ts`), behavior);
  }
  const entries = models.map(({ id, timeoutMs, checkDeadlock }) => ({
    id,
    spec: `${id}.tla.ts`,
    watch: [],
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(checkDeadlock === undefined ? {} : { checkDeadlock }),
  }));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: 1, models: entries }));
  const children = await observe(childSocket);
  const holders = await observe(holderSocket);
  const args = [
    "--all",
    "--cwd",
    dir,
    "--manifest",
    "manifest.json",
    "--tla-module",
    tlaModule,
    "--out-json",
    "r.json",
  ];
  const runner = Bun.spawn([runtime, SCRIPT, ...args], {
    env: {
      PATH: process.env["PATH"] ?? "",
      FAKE_TLA_LOG: log,
      FAKE_TLA_OBSERVER: childSocket,
      FAKE_TLA_HOLDERS: holderSocket,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  cleanups.push(async () => {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill("SIGKILL");
    // Closing the sockets ends every stand-in process still running, so no pid is signalled after it may have exited.
    await Promise.all([children.stop(), holders.stop()]);
    rmSync(dir, { recursive: true, force: true });
  });
  const code = await within(runner.exited, RUN_LIMIT_MS, "review-evidence.mjs did not finish");
  const { checksByChild, connected, holders: holderCount } = readLog(log);
  await within(children.gone(connected), GONE_LIMIT_MS, "a TLA-ts child outlived the run");
  await within(holders.arrivals(holderCount), GONE_LIMIT_MS, "a pipe holder never held the child's output");
  const reportPath = join(dir, "r.json");
  if (!existsSync(reportPath)) {
    throw new Error(`review-evidence.mjs wrote no report: ${await new Response(runner.stderr).text()}`);
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { tla: { models: Outcome[] } };
  const outcomes = report.tla.models;
  return {
    code,
    statuses: Object.fromEntries(outcomes.map(({ id, status }) => [id, status])),
    outcome: (id) => outcomes.find((outcome) => outcome.id === id),
    checksByChild,
  };
}

test("one child checks every model, keeping a pass, a violation, a throw and a missing spec apart", async () => {
  const run = await runEvidence([
    { id: "first", behavior: "pass" },
    { id: "broken", behavior: "violation" },
    { id: "thrown", behavior: "throw" },
    { id: "absent" },
    { id: "last", behavior: "pass" },
  ]);
  expect(run.statuses).toEqual({ first: "pass", broken: "violation", thrown: "error", absent: "error", last: "pass" });
  expect(run.outcome("broken")?.violation?.name).toBe("neverTwo");
  expect(run.outcome("broken")?.violation?.trace.map((step) => step.action)).toEqual(["Init", "bump"]);
  expect(run.outcome("thrown")?.error).toBe("the fake checker gave up");
  expect(run.outcome("absent")?.error).toBe("Spec file not found: absent.tla.ts");
  expect(run.checksByChild).toEqual([["first", "broken", "thrown", "last"]]);
  expect(run.code).toBe(1);
});

test("a model that hangs past its time limit is an error of its own and the rest run in a fresh child", async () => {
  const run = await runEvidence([
    { id: "before", behavior: "pass" },
    { id: "stuck", behavior: "hang", timeoutMs: 200 },
    { id: "after", behavior: "pass" },
  ]);
  expect(run.statuses).toEqual({ before: "pass", stuck: "error", after: "pass" });
  expect(run.outcome("stuck")?.error).toStartWith("Timed out after 200 ms");
  expect(run.checksByChild).toEqual([["before", "stuck"], ["after"]]);
});

test("a child that dies during a model costs only that model and the rest run in a fresh child", async () => {
  const run = await runEvidence([
    { id: "before", behavior: "pass" },
    { id: "dies", behavior: "crash" },
    { id: "after", behavior: "pass" },
  ]);
  expect(run.statuses).toEqual({ before: "pass", dies: "error", after: "pass" });
  expect(run.outcome("dies")?.error).toStartWith("The TLA-ts process exited with code 3 before reporting a result");
  expect(run.checksByChild).toEqual([["before", "dies"], ["after"]]);
});

test("the run ends, with its child stopped, when the child stays alive after its last result", async () => {
  const run = await runEvidence([
    { id: "first", behavior: "pass" },
    { id: "lingers", behavior: "linger" },
  ]);
  expect(run.statuses).toEqual({ first: "pass", lingers: "pass" });
  expect(run.checksByChild).toEqual([["first", "lingers"]]);
  expect(run.code).toBe(0);
});

const strayLines = [
  ["garbled", "text that is not JSON"],
  ["null", "JSON that is not a protocol message"],
] as const;
for (const [behavior, what] of strayLines) {
  test(`a protocol line holding ${what} costs only the model that wrote it`, async () => {
    const run = await runEvidence([
      { id: "writer", behavior },
      { id: "after", behavior: "pass" },
    ]);
    expect(run.statuses).toEqual({ writer: "error", after: "pass" });
    expect(run.outcome("writer")?.error).toBe("The TLA-ts process wrote an unreadable result");
    expect(run.checksByChild).toEqual([["writer"], ["after"]]);
  });
}

const heldPipes = [
  ["hold-and-exit", undefined, "The TLA-ts process exited with code 4 before reporting a result"],
  ["hold-and-hang", 200, "Timed out after 200 ms"],
] as const;
for (const [behavior, timeoutMs, reason] of heldPipes) {
  test(`a subprocess that keeps the child's output open does not hold the run (${behavior})`, async () => {
    const run = await runEvidence([
      { id: "holds", behavior, timeoutMs },
      { id: "after", behavior: "pass" },
    ]);
    expect(run.statuses).toEqual({ holds: "error", after: "pass" });
    expect(run.outcome("holds")?.error).toStartWith(reason);
    expect(run.checksByChild).toEqual([["holds"], ["after"]]);
  });
}

test("every model is an error with the reason, after a single attempt, when TLA-ts does not load", async () => {
  const run = await runEvidence(
    [
      { id: "one", behavior: "pass" },
      { id: "two", behavior: "pass" },
    ],
    join(FIXTURES, "broken-tla.mjs"),
  );
  expect(run.statuses).toEqual({ one: "error", two: "error" });
  expect(run.outcome("two")?.error).toContain("fake TLA-ts failed to load");
  expect(run.checksByChild).toEqual([[]]);
});

test("Bun receives the checker path and the full batch even when Node is installed", async () => {
  const run = await runEvidence(
    [
      { id: "first", behavior: "pass" },
      { id: "second", behavior: "pass" },
    ],
    join(FIXTURES, "fake-tla.mjs"),
    process.execPath,
  );
  expect(run.code).toBe(0);
  expect(run.checksByChild).toEqual([["first", "second"]]);
});

test("checkDeadlock opt-in forwards config.checkDeadlock to TLA-ts", async () => {
  const run = await runEvidence([
    { id: "enabled", behavior: "terminal", checkDeadlock: true },
    { id: "disabled", behavior: "terminal", checkDeadlock: false },
    { id: "default", behavior: "terminal" },
  ]);
  expect(run.statuses).toEqual({ enabled: "violation", disabled: "pass", default: "pass" });
  expect(run.outcome("enabled")?.violation?.name).toBe("deadlock");
  expect(run.code).toBe(1);
});

test("a vacuous model that explores zero distinct states fails", async () => {
  const run = await runEvidence([
    { id: "vacuous", behavior: "vacuous" },
    { id: "ok", behavior: "pass" },
  ]);
  expect(run.statuses).toEqual({ vacuous: "error", ok: "pass" });
  expect(run.outcome("vacuous")?.error).toContain("explored 0 distinct states");
  expect(run.code).toBe(1);
});
