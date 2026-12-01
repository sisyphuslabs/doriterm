import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";

type Concurrency = { group: string; "cancel-in-progress"?: string | boolean; queue?: string };
type Workflow = { on: { push?: { branches?: string[] }; pull_request?: unknown }; concurrency?: Concurrency };

const DIR = join(import.meta.dir, "..", "..", ".github", "workflows");
const workflows = readdirSync(DIR)
  .filter((file) => file.endsWith(".yml"))
  .map((file) => ({ file, workflow: Bun.YAML.parse(readFileSync(join(DIR, file), "utf8")) as Workflow }));
const onDevPush = workflows.filter(({ workflow }) => workflow.on.push?.branches?.includes("dev") === true);

type Event = { github: Record<string, Value>; inputs?: Record<string, Value> };
const push: Event = { github: { event_name: "push", ref: "refs/heads/dev", run_id: 101 } };
const pullRequest: Event = {
  github: { event_name: "pull_request", ref: "refs/pull/7/merge", run_id: 102, event: { pull_request: { number: 7 } } },
};

/** A concurrency property for one event: a literal as written, an expression as the server evaluates it. */
const valueOf = (property: string | boolean | undefined, fallback: Value, event: Event): Value =>
  property === undefined
    ? fallback
    : typeof property === "string" && property.trim().startsWith("${{")
      ? evaluate(property, { contexts: event })
      : property;
const policy = (concurrency: Concurrency, event: Event): { cancels: Value; queue: Value } => ({
  cancels: valueOf(concurrency["cancel-in-progress"], false, event),
  queue: valueOf(concurrency.queue, "single", event),
});

test("the workflows a dev push starts are the ones this policy covers", () => {
  expect(onDevPush.map(({ file }) => file).toSorted()).toEqual([
    "ci.yml",
    "deploy-get.yml",
    "deploy-landing.yml",
    "deploy-web.yml",
    "from-zero.yml",
  ]);
});

/** CI's run on a dev push, as it starts: what starts deploy-web.yml's production path (#3103, #3296). */
const ciOnDev: Event = {
  github: {
    event_name: "workflow_run",
    ref: "refs/heads/dev",
    run_id: 104,
    event: { action: "in_progress", workflow_run: { conclusion: null, event: "push" } },
  },
};

// A deploy must not be lost: each waiting dev deploy is kept, in order (#2361, #1783, #868).
test("every dev deploy waits its turn: none is cancelled, running or waiting", () => {
  const deploys = [
    ["deploy-get.yml", push],
    ["deploy-landing.yml", push],
    ["deploy-web.yml", push],
    ["deploy-web.yml", ciOnDev],
  ] as const;
  for (const [file, event] of deploys) {
    const concurrency = workflows.find((entry) => entry.file === file)?.workflow.concurrency;
    if (concurrency === undefined) throw new Error(`${file} has no concurrency group`);
    expect({ file, ...policy(concurrency, event) }).toEqual({ file, cancels: false, queue: "max" });
  }
});

// CI on dev never cancels a running run, and a newer push replaces only the run still WAITING: the tip always gets a
// run, and a green run on a commit covers every merge up to it. Queueing every push would run them one after another
// for hours and take the runner slots pull requests need (LEAD ruling, 2026-11-27).
test("dev CI never cancels a running run and keeps one waiting run, so the tip always runs", () => {
  for (const file of ["ci.yml", "from-zero.yml"]) {
    const concurrency = onDevPush.find((entry) => entry.file === file)?.workflow.concurrency;
    if (concurrency === undefined) throw new Error(`${file} has no concurrency group`);
    expect({ file, ...policy(concurrency, push) }).toEqual({ file, cancels: false, queue: "single" });
  }
});

// GitHub rejects queue: max together with cancel-in-progress: true, so a pull request that cancels its older run keeps
// the single pending slot; a newer push to it still replaces its older run.
test("a pull request run that cancels its older run keeps the single pending slot GitHub requires for that", () => {
  for (const { file, workflow } of onDevPush) {
    if (workflow.on.pull_request === undefined || workflow.concurrency === undefined) continue;
    const { cancels, queue } = policy(workflow.concurrency, pullRequest);
    if (cancels === true) expect({ file, queue }).toEqual({ file, queue: "single" });
  }
});

type Job = { name?: string; if?: string; needs?: string | string[] };
type PullRequestWorkflow = { on: { pull_request?: { types?: string[] } | null }; jobs: Record<string, Job> };
const pullRequestWorkflows = workflows
  .filter(({ workflow }) => workflow.on.pull_request !== undefined)
  .map(({ file }) => ({
    file,
    workflow: Bun.YAML.parse(readFileSync(join(DIR, file), "utf8")) as PullRequestWorkflow,
  }));

/** A pull request from this repository, labelled for a staging deploy, so only its draft state decides what runs. */
const prEvent = (draft: boolean): Event => ({
  github: {
    event_name: "pull_request",
    ref: "refs/pull/7/merge",
    repository: "sisyphuslabs/doriterm",
    event: {
      pull_request: {
        number: 7,
        draft,
        labels: [{ name: "deploy-staging" }],
        head: { repo: { full_name: "sisyphuslabs/doriterm" } },
      },
    },
  },
});

/**
 * The jobs that run for one event, by id, with the name each reports under. A job runs when its if: holds and every job
 * it needs ran, unless its if: calls a status function; a skipped job still reports, as a success.
 */
/**
 * The name a job reports under. A running job's name that is one expression is evaluated; a skipped job's is not:
 * GitHub reports it as the expression's text (seen on #3241's draft run). A name with a matrix value inside ("Web e2e
 * (${{ matrix.shard }}/4)") is never a merge check, so it is kept as written.
 */
const nameOf = (id: string, job: Job, event: Event, runs: boolean): string => {
  const name = job.name?.trim() ?? id;
  const expression = /^\$\{\{([\s\S]*)\}\}$/.exec(name);
  if (expression === null) return name;
  return runs ? String(evaluate(name, { contexts: event })) : (expression[1] ?? "").trim();
};

const plan = (jobs: Record<string, Job>, event: Event): Record<string, { runs: boolean; name: string }> => {
  const seen = new Map<string, boolean>();
  const runs = (id: string): boolean => {
    const known = seen.get(id);
    if (known !== undefined) return known;
    const job = jobs[id];
    if (job === undefined) throw new Error(`no job ${id}`);
    const upstream =
      [job.needs ?? []].flat().every(runs) || /\b(?:always|cancelled|failure|success)\(\)/.test(job.if ?? "");
    const result =
      upstream && (job.if === undefined || Boolean(evaluate(job.if, { contexts: event, status: "success" })));
    seen.set(id, result);
    return result;
  };
  return Object.fromEntries(
    Object.entries(jobs).map(([id, job]) => [id, { runs: runs(id), name: nameOf(id, job, event, runs(id)) }]),
  );
};

// The contexts a pull request merges on: the three dev requires and Changelog, which the merge gate reads.
const MERGE_CHECKS = ["Check", "Relay e2e", "Web e2e", "Changelog"];

// Queued draft runs from many lanes held the org's runner slots while dev's deploy CI waited with 0 jobs for 15+ min
// (2026-12-01): a draft pull request runs no job in any workflow, and leaving draft starts them. A skipped job is reported
// as a success, so no job reports a merge check's name on a draft: a pull request just marked ready cannot merge on the
// draft run's skipped checks before its own run reports them.
test("a draft pull request runs no job and reports no merge check; ready for review runs them", () => {
  expect(pullRequestWorkflows.map(({ file }) => file).toSorted()).toEqual([
    "capture-text.yml",
    "changelog.yml",
    "ci.yml",
    "deploy-get.yml",
    "deploy-landing.yml",
    "deploy-web.yml",
    "from-zero.yml",
  ]);
  const reported: string[] = [];
  for (const { file, workflow } of pullRequestWorkflows) {
    expect({ file, types: workflow.on.pull_request?.types }).toEqual({
      file,
      types: expect.arrayContaining(["synchronize", "ready_for_review"]),
    });
    const draft = plan(workflow.jobs, prEvent(true));
    const ready = plan(workflow.jobs, prEvent(false));
    for (const [id, job] of Object.entries(draft)) {
      expect({ file, id, runs: job.runs }).toEqual({ file, id, runs: false });
      expect({ file, id, merge: MERGE_CHECKS.includes(job.name) }).toEqual({ file, id, merge: false });
    }
    expect({ file, readyRuns: Object.values(ready).some((job) => job.runs) }).toEqual({ file, readyRuns: true });
    reported.push(
      ...Object.values(ready)
        .filter((job) => job.runs)
        .map((job) => job.name),
    );
  }
  expect(reported).toEqual(expect.arrayContaining(MERGE_CHECKS));
});

test("a push to dev still runs and reports the required checks under their own names", () => {
  const ci = pullRequestWorkflows.find(({ file }) => file === "ci.yml")?.workflow;
  if (ci === undefined) throw new Error("no ci.yml");
  const jobs = Object.values(plan(ci.jobs, push));
  for (const name of ["Check", "Relay e2e", "Web e2e"]) {
    expect({ name, runs: jobs.some((job) => job.runs && job.name === name) }).toEqual({ name, runs: true });
  }
});

// A cancelled run's reporters must not wait for a runner after the cancel: always() held them queued, and the pull
// request's next run waited behind them in the concurrency group (#3267). They still run after a failed part, and a
// skipped reporter reports under its name expression's text, so a cancelled run never reports a required check.
test("a cancelled run skips the e2e reporters and reports no required check; a failed part still runs them", () => {
  const ci = pullRequestWorkflows.find(({ file }) => file === "ci.yml")?.workflow;
  if (ci === undefined) throw new Error("no ci.yml");
  for (const id of ["relay-e2e", "web-e2e"]) {
    const job = ci.jobs[id];
    if (job?.if === undefined) throw new Error(`ci.yml's ${id} has no if:`);
    for (const event of [prEvent(false), push]) {
      const ran = (status: "success" | "failure" | "cancelled"): boolean =>
        Boolean(evaluate(job.if ?? "", { contexts: event, status }));
      expect({ id, success: ran("success"), failure: ran("failure"), cancelled: ran("cancelled") }).toEqual({
        id,
        success: true,
        failure: true,
        cancelled: false,
      });
      expect({ id, merge: MERGE_CHECKS.includes(nameOf(id, job, event, false)) }).toEqual({ id, merge: false });
    }
  }
});
