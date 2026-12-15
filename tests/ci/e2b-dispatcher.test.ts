// The E2B dispatcher and its standing poller on a virtual clock, against a GitHub and an E2B that live in the test, with
// faults injected where they hurt (doriterm#3870): a slow or failing sandbox start, a 502 on one run's read, a rate
// limit running low, a runner another dispatcher registered. Nothing here waits for real time or reaches a network.
import { expect, test } from "bun:test";
import {
  BUDGET_SHARE,
  CREATE_ATTEMPTS,
  dispatcher,
  READ_RETRY_MS,
  RECLAIM_MS,
  ROUND_MIN_MS,
  ROUND_MS_PER_RUN,
  roundSpacing,
  type Clock,
  type Sandboxes,
  type Swept,
} from "../../.github/e2b/dispatcher.ts";
import {
  github as makeGitHub,
  type Budget,
  type Job,
  type JobStatus,
  type ListedRun,
  type Runner,
} from "../../.github/e2b/github.ts";
import { RUNNER_LABELS } from "../../.github/e2b/naming.ts";
import { BACKSTOP_MS, DISCOVER_MS, discoverySpacing, poller } from "../../.github/e2b/poller.ts";

/** Lets every promise that can move without the clock move. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets the next layer of promises settle
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

class VirtualClock implements Clock {
  private t = 0;
  private sleepers: { at: number; resolve: () => void }[] = [];
  now = (): number => this.t;
  sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      this.sleepers.push({ at: this.t + ms, resolve });
    });
  /** Moves time forward, waking each sleeper at its own time and letting what it starts run before the next. */
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- what a sleeper starts runs before the clock moves on
      await flush();
      const due = this.sleepers.filter((s) => s.at <= end).toSorted((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.sleepers = this.sleepers.filter((s) => s !== due);
      this.t = due.at;
      due.resolve();
    }
    this.t = end;
    await flush();
  }
}

type FakeRun = {
  id: number;
  status: string;
  head_sha: string;
  jobs: Job[];
  event?: string;
  path?: string;
  created_at?: string;
};

/** GitHub as the dispatcher sees it, with a log of what was asked and faults to inject. */
function fakeGitHub(clock: VirtualClock) {
  const runs = new Map<string, FakeRun>();
  const registered = new Set<string>();
  const runners: Runner[] = [];
  const reads: string[] = [];
  const cancelled: string[] = [];
  const deleted: number[] = [];
  const faults: ((what: string) => Error | undefined)[] = [];
  let budget: Budget | undefined;
  const fault = (what: string) => {
    for (const f of faults) {
      const error = f(what);
      if (error !== undefined) throw error;
    }
  };
  const runOf = (runId: string): FakeRun => {
    const run = runs.get(runId);
    if (run === undefined) throw new Error(`no run ${runId}`);
    return run;
  };
  return {
    runs,
    registered,
    runners,
    reads,
    cancelled,
    deleted,
    faults,
    setBudget: (value: Budget | undefined) => {
      budget = value;
    },
    gh: {
      run: async (runId: string) => {
        reads.push(`run ${runId}`);
        fault(`run ${runId}`);
        const { id, status, head_sha } = runOf(runId);
        return { id, status, head_sha };
      },
      jobs: async (runId: string) => {
        reads.push(`jobs ${runId}`);
        fault(`jobs ${runId}`);
        return structuredClone(runOf(runId).jobs);
      },
      devRuns: async (status: "queued" | "in_progress"): Promise<ListedRun[]> => {
        reads.push(`devRuns ${status}`);
        fault(`devRuns ${status}`);
        return [...runs.values()]
          .filter((run) => run.status === status)
          .map((run) => ({
            id: run.id,
            status: run.status,
            head_sha: run.head_sha,
            event: run.event ?? "push",
            path: run.path ?? ".github/workflows/ci.yml",
            created_at: run.created_at ?? new Date(clock.now()).toISOString(),
          }));
      },
      jitConfig: async (name: string, _groupId: number, labels: readonly string[]) => {
        fault(`jit ${name}`);
        expect(labels.slice(0, RUNNER_LABELS.length)).toEqual([...RUNNER_LABELS]);
        if (registered.has(name)) return undefined;
        registered.add(name);
        return `jit-${name}`;
      },
      runners: async () => structuredClone(runners),
      deleteRunner: async (id: number) => {
        deleted.push(id);
        const name = runners.find((runner) => runner.id === id)?.name;
        if (name !== undefined) registered.delete(name);
        runners.splice(
          runners.findIndex((runner) => runner.id === id),
          1,
        );
      },
      cancelRun: async (runId: string) => {
        cancelled.push(runId);
      },
      budget: () => budget,
    },
  };
}

/** E2B as the dispatcher sees it: when each sandbox was asked for and started, and faults to inject. */
function fakeSandboxes(clock: VirtualClock) {
  const created: { key: string; job: string; at: number }[] = [];
  const started: { id: string; jit: string; at: number }[] = [];
  const killed: string[] = [];
  const createDelay = new Map<string, number>();
  const createFailures = new Map<string, number>();
  let next = 0;
  const sandboxes: Sandboxes = {
    create: async (metadata, key) => {
      created.push({ key, job: `${metadata.run_id}-${metadata.job}`, at: clock.now() });
      const delay = createDelay.get(metadata.run_id) ?? 0;
      if (delay > 0) await clock.sleep(delay);
      const failures = createFailures.get(metadata.run_id) ?? 0;
      if (failures > 0) {
        createFailures.set(metadata.run_id, failures - 1);
        throw new Error("E2B: 503 no capacity");
      }
      return `sbx-${metadata.run_id}-${metadata.job}-${next++}`;
    },
    startRunner: async (id, jit) => {
      started.push({ id, jit, at: clock.now() });
    },
    kill: async (id) => {
      killed.push(id);
    },
  };
  return { sandboxes, created, started, killed, createDelay, createFailures };
}

let jobIds = 1;
const job = (runId: number, name: string, status: JobStatus = "queued", attempt = 1): Job => ({
  id: jobIds++,
  name,
  status,
  labels: [...RUNNER_LABELS, `doriterm-ci-${runId}-${name}`],
  run_attempt: attempt,
});

function setup() {
  const clock = new VirtualClock();
  const github = fakeGitHub(clock);
  const e2b = fakeSandboxes(clock);
  const swept: string[] = [];
  const lines: string[] = [];
  const sweep = async (runId: string): Promise<Swept> => {
    swept.push(runId);
    return { sandboxes: 0, runners: 0, leftSandboxes: 0, leftRunners: 0 };
  };
  const dispatch = dispatcher({
    gh: github.gh,
    sandboxes: e2b.sandboxes,
    sweep,
    groupId: 13,
    clock,
    log: (line) => lines.push(line),
  });
  return { clock, github, e2b, swept, lines, dispatch };
}

test("a run's queued routed jobs get a runner each in one read, finished ones lose their sandbox, an ended run is swept once", async () => {
  const { github, e2b, swept, dispatch, clock } = setup();
  const run: FakeRun = { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check"), job(1, "shard-plan")] };
  run.jobs.push({ ...job(1, "macos"), labels: ["macos-15"] });
  github.runs.set("1", run);
  dispatch.add("1", "aaa");
  await dispatch.round();
  await dispatch.settle();
  expect(e2b.started.map((s) => s.jit).toSorted()).toEqual([
    "jit-e2b-doriterm-1-check",
    "jit-e2b-doriterm-1-shard-plan",
  ]);
  // A job not routed to E2B is not this dispatcher's.
  expect(e2b.created).toHaveLength(2);
  // One read per round while jobs are still going: the run itself is not read.
  expect(github.reads).toEqual(["jobs 1"]);

  for (const j of run.jobs) j.status = "completed";
  run.status = "completed";
  await clock.advance(dispatch.spacing());
  await dispatch.round();
  expect(e2b.killed).toHaveLength(2);
  expect(swept).toEqual(["1"]);
  expect(dispatch.openRuns()).toEqual([]);
});

test("a slow sandbox start in one run holds up neither the round nor another run's jobs", async () => {
  const { github, e2b, dispatch, clock } = setup();
  github.runs.set("1", { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check")] });
  github.runs.set("2", { id: 2, status: "in_progress", head_sha: "bbb", jobs: [job(2, "check")] });
  e2b.createDelay.set("1", 30_000);
  dispatch.add("1", "aaa");
  dispatch.add("2", "bbb");
  await dispatch.round();
  // The round is over at t=0 although run 1's sandbox takes 30 s; run 2's runner started at once.
  expect(clock.now()).toBe(0);
  expect(e2b.started.map((s) => [s.jit, s.at])).toEqual([["jit-e2b-doriterm-2-check", 0]]);
  // The next round does not start run 1's job a second time while its start is in flight.
  await clock.advance(dispatch.spacing());
  await dispatch.round();
  expect(e2b.created.filter((c) => c.job === "1-check")).toHaveLength(1);
  await clock.advance(30_000);
  await dispatch.settle();
  expect(e2b.started.map((s) => s.jit).toSorted()).toEqual(["jit-e2b-doriterm-1-check", "jit-e2b-doriterm-2-check"]);
});

test("a failed read delays only its own run, and its wait grows until a read succeeds", async () => {
  const { github, e2b, dispatch, clock, lines } = setup();
  github.runs.set("1", { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check")] });
  github.runs.set("2", { id: 2, status: "in_progress", head_sha: "bbb", jobs: [job(2, "check")] });
  let failing = 3;
  github.faults.push((what) =>
    what === "jobs 1" && failing-- > 0 ? new Error("GET jobs: 502 Bad Gateway") : undefined,
  );
  dispatch.add("1", "aaa");
  dispatch.add("2", "bbb");
  const readsOfRun1: number[] = [];
  for (let i = 0; i <= 7 * (READ_RETRY_MS / 1_000); i++) {
    const before = github.reads.filter((r) => r === "jobs 1").length;
    // oxlint-disable-next-line no-await-in-loop -- rounds follow each other on the virtual clock
    await dispatch.round();
    if (github.reads.filter((r) => r === "jobs 1").length > before) readsOfRun1.push(clock.now());
    // oxlint-disable-next-line no-await-in-loop -- as above
    await clock.advance(1_000);
  }
  await dispatch.settle();
  // Run 2 was served in the first round, beside run 1's failure.
  expect(e2b.started.find((s) => s.jit === "jit-e2b-doriterm-2-check")?.at).toBe(0);
  // Run 1 is read again after 2 s, then 4 s, then 8 s, and served on the read that succeeds.
  expect(readsOfRun1).toEqual([0, READ_RETRY_MS, 3 * READ_RETRY_MS, 7 * READ_RETRY_MS]);
  expect(e2b.started.find((s) => s.jit === "jit-e2b-doriterm-1-check")?.at).toBe(7 * READ_RETRY_MS);
  expect(lines.filter((l) => l.includes("a read failed"))).toHaveLength(3);
  expect(github.cancelled).toEqual([]);
});

test("E2B that cannot start a sandbox cancels that run only, after its attempts with back-off, and it is swept", async () => {
  const { github, e2b, dispatch, clock, swept } = setup();
  github.runs.set("1", { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check"), job(1, "android")] });
  github.runs.set("2", { id: 2, status: "in_progress", head_sha: "bbb", jobs: [job(2, "check")] });
  e2b.createFailures.set("1", 100);
  dispatch.add("1", "aaa");
  dispatch.add("2", "bbb");
  await dispatch.round();
  await clock.advance(10_000);
  await dispatch.settle();
  // Three attempts each for run 1's jobs at 0, 2 and 6 s, all with the same idempotency key per job.
  const attempts = e2b.created.filter((c) => c.job === "1-check");
  expect(attempts.map((c) => c.at)).toEqual([0, 2_000, 6_000]);
  expect(attempts).toHaveLength(CREATE_ATTEMPTS);
  expect(new Set(attempts.map((c) => c.key)).size).toBe(1);
  expect(github.cancelled).toEqual(["1"]);
  expect(dispatch.unserved()).toBe(1);
  expect(e2b.started.map((s) => s.jit)).toEqual(["jit-e2b-doriterm-2-check"]);
  await dispatch.round();
  expect(swept).toEqual(["1"]);
  expect(dispatch.openRuns()).toEqual(["2"]);
});

test("a job whose runner another dispatcher registered is left to it, and reclaimed when that runner never came online", async () => {
  const { github, e2b, dispatch, clock } = setup();
  github.runs.set("1", { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check")] });
  github.registered.add("e2b-doriterm-1-check");
  github.runners.push({ id: 77, name: "e2b-doriterm-1-check", status: "offline", busy: false });
  dispatch.add("1", "aaa");
  await dispatch.round();
  await dispatch.settle();
  expect(e2b.created).toHaveLength(0);
  await clock.advance(RECLAIM_MS - 1_000);
  await dispatch.round();
  await dispatch.settle();
  expect(github.deleted).toEqual([]);
  await clock.advance(1_000);
  await dispatch.round();
  await dispatch.settle();
  expect(github.deleted).toEqual([77]);
  expect(e2b.started.map((s) => s.jit)).toEqual(["jit-e2b-doriterm-1-check"]);
});

test("a run that has not ended is read once a round; its own state only when every job it lists has completed", async () => {
  const { github, dispatch, clock } = setup();
  const run: FakeRun = { id: 1, status: "in_progress", head_sha: "aaa", jobs: [job(1, "check", "in_progress")] };
  github.runs.set("1", run);
  dispatch.add("1", "aaa");
  for (let i = 0; i < 5; i++) {
    // oxlint-disable-next-line no-await-in-loop -- rounds on the virtual clock
    await dispatch.round();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await clock.advance(dispatch.spacing());
  }
  expect(github.reads).toEqual(Array.from({ length: 5 }, () => "jobs 1"));
  // Every listed job done, but the run goes on (a job behind needs: is not created yet): read, kept open.
  run.jobs[0] = { ...(run.jobs[0] as Job), status: "completed" };
  await dispatch.round();
  expect(github.reads.slice(-2)).toEqual(["jobs 1", "run 1"]);
  expect(dispatch.openRuns()).toEqual(["1"]);
});

test("rounds are spaced by the open runs and slowed by a rate limit that runs short, never past its reset", () => {
  expect(roundSpacing(0, undefined, 0)).toBe(ROUND_MIN_MS);
  expect(roundSpacing(1, undefined, 0)).toBe(ROUND_MIN_MS);
  expect(roundSpacing(4, undefined, 0)).toBe(4 * ROUND_MS_PER_RUN);
  const now = 1_000_000;
  // Plenty left: the base spacing.
  expect(roundSpacing(4, { limit: 5000, remaining: 4900, resetAt: now + 3_600_000 }, now)).toBe(4 * ROUND_MS_PER_RUN);
  // 100 left with 10 min to go: 4 reads a round within half of it means a round every 48 s.
  expect(roundSpacing(4, { limit: 5000, remaining: 100, resetAt: now + 600_000 }, now)).toBe(
    Math.ceil((600_000 * 4) / (100 * BUDGET_SHARE)),
  );
  // Nothing left: wait for the reset.
  expect(roundSpacing(4, { limit: 5000, remaining: 0, resetAt: now + 90_000 }, now)).toBe(90_000);
});

test("looking for runs keeps its pace while the rate limit holds and slows when it runs short", () => {
  const now = 5_000;
  expect(discoverySpacing(undefined, now)).toBe(DISCOVER_MS);
  expect(discoverySpacing({ limit: 5000, remaining: 4000, resetAt: now + 1_800_000 }, now)).toBe(DISCOVER_MS);
  expect(discoverySpacing({ limit: 5000, remaining: 40, resetAt: now + 600_000 }, now)).toBe(60_000);
});

test("the poller reads a run the moment it finds it, so the first jobs of a dev push get runners within one turn", async () => {
  const { github, e2b, dispatch, clock } = setup();
  const since = Date.parse("2026-12-15T00:00:00Z");
  const p = poller({ gh: github.gh, dispatch, since: 0, clock, log: () => {} });
  await p.step();
  expect(e2b.created).toEqual([]);
  // A dev push lands between two turns.
  await clock.advance(700);
  github.runs.set("5", { id: 5, status: "queued", head_sha: "ccc", jobs: [job(5, "check"), job(5, "shard-plan")] });
  // Not this poller's: a pull request's run, another workflow's, and a run from before SINCE (checked separately).
  github.runs.set("6", { id: 6, status: "queued", head_sha: "ddd", jobs: [job(6, "check")], event: "pull_request" });
  github.runs.set("7", {
    id: 7,
    status: "queued",
    head_sha: "eee",
    jobs: [job(7, "check")],
    path: ".github/workflows/release.yml",
  });
  await clock.advance(p.spacing() - 700);
  await p.step();
  await dispatch.settle();
  expect(e2b.started.map((s) => [s.jit, s.at])).toEqual([
    ["jit-e2b-doriterm-5-check", DISCOVER_MS],
    ["jit-e2b-doriterm-5-shard-plan", DISCOVER_MS],
  ]);
  expect(dispatch.openRuns()).toEqual(["5"]);
  // A run created before SINCE is left alone.
  const old = poller({ gh: github.gh, dispatch: setup().dispatch, since, clock, log: () => {} });
  github.runs.set("8", { id: 8, status: "queued", head_sha: "fff", jobs: [], created_at: "2026-12-14T00:00:00Z" });
  await old.step();
  expect(github.reads.filter((r) => r === "jobs 8")).toEqual([]);
});

test("the poller reads dev's in-progress runs only every BACKSTOP_MS, and a failed listing never stops the rounds", async () => {
  const { github, dispatch, clock, lines } = setup();
  github.runs.set("9", { id: 9, status: "in_progress", head_sha: "ggg", jobs: [job(9, "check", "in_progress")] });
  const p = poller({ gh: github.gh, dispatch, since: 0, clock, log: (line) => lines.push(line) });
  for (let t = 0; t < 60_000; t += DISCOVER_MS) {
    // oxlint-disable-next-line no-await-in-loop -- turns on the virtual clock
    await p.step();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await clock.advance(DISCOVER_MS);
  }
  expect(github.reads.filter((r) => r === "devRuns in_progress")).toHaveLength(60_000 / BACKSTOP_MS);
  expect(github.reads.filter((r) => r === "devRuns queued")).toHaveLength(60_000 / DISCOVER_MS);
  // Listing fails from now on: the open run is still read every round.
  github.faults.push((what) => (what.startsWith("devRuns") ? new Error("GET runs: 500") : undefined));
  const before = github.reads.filter((r) => r === "jobs 9").length;
  for (let t = 0; t < 30_000; t += DISCOVER_MS) {
    // oxlint-disable-next-line no-await-in-loop -- turns on the virtual clock
    await p.step();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await clock.advance(DISCOVER_MS);
  }
  expect(github.reads.filter((r) => r === "jobs 9").length - before).toBeGreaterThanOrEqual(10);
  // And the failed listing is retried with a growing wait, not every turn.
  expect(lines.filter((l) => l.startsWith("finding runs failed")).length).toBeLessThan(30_000 / DISCOVER_MS);
});

test("GitHub reads are conditional: an unchanged answer (304) returns the last body and spends no rate limit", async () => {
  const calls: { url: string; ifNoneMatch: string | null }[] = [];
  let version = 1;
  let remaining = 4999;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const url = String(input);
    calls.push({ url, ifNoneMatch: headers.get("if-none-match") });
    const etag = `"v${version}"`;
    const rate = { "x-ratelimit-limit": "5000", "x-ratelimit-reset": "1800000000" };
    if (url.includes("generate-jitconfig")) {
      return new Response("{}", { status: 409, headers: { ...rate, "x-ratelimit-remaining": String(--remaining) } });
    }
    if (headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ...rate, etag, "x-ratelimit-remaining": String(remaining) },
      });
    }
    return Response.json(
      { workflow_runs: [{ id: version, status: "queued" }] },
      { headers: { ...rate, etag, "x-ratelimit-remaining": String(--remaining) } },
    );
  }) as typeof fetch;
  const gh = makeGitHub(async () => "token", fetchImpl);
  expect((await gh.devRuns("queued")).map((r) => r.id)).toEqual([1]);
  expect((await gh.devRuns("queued")).map((r) => r.id)).toEqual([1]);
  expect(calls.map((c) => c.ifNoneMatch)).toEqual([null, '"v1"']);
  expect(gh.budget()).toEqual({ limit: 5000, remaining: 4998, resetAt: 1_800_000_000_000 });
  version = 2;
  expect((await gh.devRuns("queued")).map((r) => r.id)).toEqual([2]);
  expect(gh.budget()?.remaining).toBe(4997);
  // A runner name taken already answers undefined, not an error, and a POST is never conditional.
  expect(await gh.jitConfig("e2b-doriterm-1-check", 13, RUNNER_LABELS)).toBeUndefined();
  expect(calls.at(-1)?.ifNoneMatch).toBeNull();
});

test("a released job of an overlapping dev push gets its runner within one round, not a minute later", async () => {
  // The case #3870 measured: a job that becomes queued while three other runs are open (two pushes and a deploy).
  const { github, e2b, dispatch, clock } = setup();
  for (const id of [1, 2, 3]) {
    github.runs.set(String(id), { id, status: "in_progress", head_sha: "x", jobs: [job(id, "check", "in_progress")] });
    dispatch.add(String(id), "x");
  }
  const p = poller({ gh: github.gh, dispatch, since: 0, clock, log: () => {} });
  const promotedAt = 4_321;
  let served = Number.NaN;
  for (let t = 0; t < 20_000; t += DISCOVER_MS) {
    if (clock.now() >= promotedAt && github.runs.get("2")?.jobs.length === 1) {
      github.runs.get("2")?.jobs.push(job(2, "relay-e2e-2"));
    }
    // oxlint-disable-next-line no-await-in-loop -- turns on the virtual clock
    await p.step();
    if (Number.isNaN(served))
      served = e2b.started.find((s) => s.jit === "jit-e2b-doriterm-2-relay-e2e-2")?.at ?? Number.NaN;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await clock.advance(p.spacing());
  }
  // Three open runs space rounds 4.5 s apart, so the job waits at most one round.
  expect(served - promotedAt).toBeLessThanOrEqual(3 * ROUND_MS_PER_RUN + DISCOVER_MS);
});
