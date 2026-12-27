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
    "bench-cache.yml",
    "ci.yml",
    "deploy-get.yml",
    "deploy-landing.yml",
    "deploy-mcp.yml",
    "deploy-web.yml",
    "from-zero.yml",
  ]);
});

// A deploy must not be lost: each waiting dev deploy is kept, in order (#2361, #1783, #868).
test("every dev deploy waits its turn: none is cancelled, running or waiting", () => {
  const deploys = [
    ["deploy-get.yml", push],
    ["deploy-landing.yml", push],
    ["deploy-mcp.yml", push],
    ["deploy-web.yml", push],
  ] as const;
  for (const [file, event] of deploys) {
    const concurrency = workflows.find((entry) => entry.file === file)?.workflow.concurrency;
    if (concurrency === undefined) throw new Error(`${file} has no concurrency group`);
    expect({ file, ...policy(concurrency, event) }).toEqual({ file, cancels: false, queue: "max" });
  }
});

// CI on dev never cancels a running job. Each dev push's run has a group of its own commit, so its Check starts at once
// and production follows it within minutes (#3296): one group for the whole run kept one run going and one waiting, and
// a newer push replaced the waiting run before any of its jobs ran. A dev push's from-zero.yml run cancels the run of the
// head it supersedes rather than waiting about 50 minutes behind it, except the run of a release pull request's merge,
// the commit a release tag goes on: that one has a group of its own, so it always finishes (#4090).
test("each dev push's CI run starts at once in a group of its own commit; from-zero cancels a superseded run but a release merge's", () => {
  const ci = onDevPush.find((entry) => entry.file === "ci.yml")?.workflow.concurrency;
  const fromZero = onDevPush.find((entry) => entry.file === "from-zero.yml")?.workflow.concurrency;
  if (ci === undefined || fromZero === undefined) throw new Error("ci.yml or from-zero.yml has no concurrency group");
  const pushOf = (sha: string): Event => ({ github: { ...push.github, workflow: "CI", sha } });
  /** A group written as text with expressions inside, as the server fills it in. */
  const filled = (event: Event): string =>
    ci.group.replace(/\$\{\{([\s\S]*?)\}\}/g, (expression) => String(evaluate(expression, { contexts: event })));
  expect(filled(pushOf("aaa"))).toBe("CI-aaa");
  expect(filled(pushOf("bbb"))).toBe("CI-bbb");
  expect(filled({ github: { ...pullRequest.github, workflow: "CI" } })).toBe("CI-refs/pull/7/merge");
  expect(filled({ github: { event_name: "schedule", ref: "refs/heads/dev", workflow: "CI" } })).toBe("CI-nightly");
  expect(policy(ci, push)).toEqual({ cancels: false, queue: "single" });
  expect(policy(fromZero, push)).toEqual({ cancels: true, queue: "single" });
  const fromZeroGroup = (event: Event): string =>
    fromZero.group.replace(/\$\{\{([\s\S]*?)\}\}/g, (expression) => String(evaluate(expression, { contexts: event })));
  const devPush = (sha: string, message: string): Event => ({
    github: { ...push.github, workflow: "From zero", sha, event: { head_commit: { message } } },
  });
  expect(fromZeroGroup(devPush("aaa", "Merge pull request #4087 from sisyphuslabs/fix/2932-close-window"))).toBe(
    "From zero-refs/heads/dev",
  );
  expect(fromZeroGroup(devPush("bbb", "Merge pull request #4088 from sisyphuslabs/release/v0.1.90"))).toBe(
    "From zero-refs/heads/dev-bbb",
  );
  expect(
    fromZeroGroup({ github: { event_name: "schedule", ref: "refs/heads/dev", workflow: "From zero", sha: "ccc" } }),
  ).toBe("From zero-refs/heads/dev");
  expect(policy(fromZero, { github: { event_name: "schedule", ref: "refs/heads/dev" } }).cancels).toBe(false);
});

type CiJob = { concurrency?: Concurrency; strategy?: { matrix?: Record<string, unknown> } };
const jobsOf = (file: string): Record<string, CiJob> =>
  (Bun.YAML.parse(readFileSync(join(DIR, file), "utf8")) as { jobs: Record<string, CiJob> }).jobs;
// ci.yml calls the Windows job's own workflow, which holds the group (#1886).
const ciJobs = { ...jobsOf("ci.yml"), ...jobsOf("windows-private-state.yml") };
/** The values of a matrix job's one dimension (shard, or arch from include), or [{}] for a plain job. */
const cells = (job: CiJob): Record<string, Value>[] => {
  const matrix = job.strategy?.matrix;
  if (matrix === undefined) return [{}];
  const include = (matrix["include"] ?? []) as Record<string, Value>[];
  if (include.length > 0) return include;
  return Object.entries(matrix).flatMap(([key, values]) => (values as Value[]).map((value) => ({ [key]: value })));
};
const jobGroup = (job: CiJob, event: Event, matrix: Record<string, Value>): Value =>
  evaluate(job.concurrency?.group ?? "", { contexts: { ...event, matrix } });

// The hosted platform jobs keep "newest wins" across dev pushes: one runs, the newest waits, a newer push replaces the
// waiting one before a runner takes it, so the org's few hosted macOS and Windows runners serve the newest commit. A
// matrix job's group carries its cell, or the cells of one run would replace each other.
const PLATFORM = ["desktop-macos", "install-macos", "ios", "windows-private-state"];
// The jobs a dev push runs on E2B each get a sandbox of their own, so they share no group with another run: a group
// across pushes made a newer push's copy wait 4-11 min for the older one and GitHub's release of the group (#3870).
const E2B = ["android", "desktop", "install-linux", "relay-e2e-part", "web-e2e-shard"];

test("a dev push's hosted platform jobs share one group per job and per matrix cell across pushes, never cancelling a running job", () => {
  const grouped = Object.entries(ciJobs).filter(([, job]) => job.concurrency !== undefined);
  expect(grouped.map(([id]) => id).toSorted()).toEqual(PLATFORM);
  const groups: Value[] = [];
  for (const [id, job] of grouped) {
    expect({ id, cancels: job.concurrency?.["cancel-in-progress"] }).toEqual({ id, cancels: false });
    for (const matrix of cells(job)) {
      const first = jobGroup(job, { github: { ...push.github, run_id: 1 } }, matrix);
      expect({ id, matrix, same: jobGroup(job, { github: { ...push.github, run_id: 2 } }, matrix) }).toEqual({
        id,
        matrix,
        same: first,
      });
      groups.push(first);
    }
  }
  expect(new Set(groups).size).toBe(groups.length);
  expect(groups).toContain("ci-dev-windows-private-state-arm64");
});

test("the jobs a dev push runs on E2B, and Check, never wait on another run's copy of themselves", () => {
  for (const id of [...E2B, "check"]) {
    const job = ciJobs[id];
    if (job === undefined) throw new Error(`ci.yml has no job ${id}`);
    expect({ id, concurrency: job.concurrency }).toEqual({ id, concurrency: undefined });
  }
  // Every routed E2B job is one of these or a short bookkeeping job, none of which has a group either.
  const routed = Object.entries(ciJobs)
    .filter(([, job]) => JSON.stringify(job).includes("doriterm-ci-"))
    .map(([id]) => id);
  for (const id of routed) expect({ id, concurrency: ciJobs[id]?.concurrency }).toEqual({ id, concurrency: undefined });
  expect(routed).toEqual(expect.arrayContaining(E2B));
});

// Pull requests, the merge queue and the nightly keep today's behaviour: each run's jobs have groups of that run only.
test("a pull request's, the merge queue's and the nightly's jobs never share a group with another run", () => {
  const events: Event[] = [
    pullRequest,
    { github: { event_name: "merge_group", ref: "refs/heads/gh-readonly-queue/dev/x", run_id: 102 } },
    { github: { event_name: "schedule", ref: "refs/heads/dev", run_id: 102 } },
  ];
  for (const event of events) {
    for (const [id, job] of Object.entries(ciJobs).filter(([, entry]) => entry.concurrency !== undefined)) {
      for (const matrix of cells(job)) {
        expect({ id, event: event.github["event_name"], group: String(jobGroup(job, event, matrix)) }).toEqual({
          id,
          event: event.github["event_name"],
          group: expect.stringContaining("ci-102-"),
        });
      }
    }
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
type PullRequestTrigger = { types?: string[]; branches?: string[]; paths?: string[]; "paths-ignore"?: string[] };
type PullRequestWorkflow = { on: { pull_request?: PullRequestTrigger | null }; jobs: Record<string, Job> };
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
 * (${{ matrix.shard }}/6)") is never a merge check, so it is kept as written.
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
    "core-windows-arm64.yml",
    "deploy-get.yml",
    "deploy-landing.yml",
    "deploy-web-pr.yml",
    "from-zero.yml",
    "perf.yml",
    "react-doctor.yml",
    "render-bench.yml",
    "review-evidence.yml",
    "update-rehearsal.yml",
    "via-cleanup.yml",
    "windows-dictation.yml",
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

// A dependency patch can change the shipped terminal without touching apps/web or the lockfile.
test.each([
  ["ci.yml", ["check", "web-e2e-shard"]],
  ["render-bench.yml", ["bench"]],
  ["perf.yml", ["scenarios"]],
] as const)("%s runs for a ready pull request changing only a dependency patch", (file, ids) => {
  const workflow = pullRequestWorkflows.find((entry) => entry.file === file)?.workflow;
  if (!workflow) throw new Error(`no pull request trigger in ${file}`);
  const trigger = workflow.on.pull_request;
  if (trigger?.branches) expect(trigger.branches).toContain("dev");
  const patches = readdirSync(join(DIR, "..", "..", "patches")).filter((name) => name.endsWith(".patch"));
  expect(patches.length).toBeGreaterThan(0);
  for (const name of patches) {
    const patch = `patches/${name}`;
    const ignored = trigger?.["paths-ignore"]?.some((pattern) => new Bun.Glob(pattern).match(patch));
    // The last matching path decides, including an exclusion after a broad match.
    const match = trigger?.paths?.findLast((pattern) => new Bun.Glob(pattern.replace(/^!/, "")).match(patch));
    const included = trigger?.paths === undefined || (match !== undefined && !match.startsWith("!"));
    expect({ patch, runs: included && !ignored }).toEqual({ patch, runs: true });
  }
  const ready = plan(workflow.jobs, prEvent(false));
  for (const id of ids) expect(ready[id]?.runs).toBe(true);
});

test("a push to dev still runs and reports the required checks under their own names", () => {
  const ci = pullRequestWorkflows.find(({ file }) => file === "ci.yml")?.workflow;
  if (ci === undefined) throw new Error("no ci.yml");
  const jobs = Object.values(plan(ci.jobs, push));
  for (const name of ["Check", "Relay e2e", "Web e2e"]) {
    expect({ name, runs: jobs.some((job) => job.runs && job.name === name) }).toEqual({ name, runs: true });
  }
});

// A cancelled run's reporters, or those of a run whose parts a newer dev push replaced, must not wait for a runner after the cancel: always() held them queued, and the pull
// request's next run waited behind them in the concurrency group (#3267). They still run after a failed part, and a
// skipped reporter reports under its name expression's text, so a cancelled run never reports a required check.
test("a cancelled run skips the e2e reporters and reports no required check; a failed part still runs them", () => {
  const ci = pullRequestWorkflows.find(({ file }) => file === "ci.yml")?.workflow;
  if (ci === undefined) throw new Error("no ci.yml");
  for (const id of ["relay-e2e", "web-e2e"]) {
    const job = ci.jobs[id];
    if (job?.if === undefined) throw new Error(`ci.yml's ${id} has no if:`);
    for (const event of [prEvent(false), push]) {
      const need = id === "relay-e2e" ? "relay-e2e-part" : "web-e2e-shard";
      const ran = (status: "success" | "failure" | "cancelled", parts: string = status, current = "true"): boolean =>
        Boolean(
          evaluate(job.if ?? "", {
            contexts: { ...event, needs: { [need]: { result: parts }, "shard-plan": { outputs: { current } } } },
            status,
          }),
        );
      expect({ id, success: ran("success"), failure: ran("failure"), cancelled: ran("cancelled") }).toEqual({
        id,
        success: true,
        failure: true,
        cancelled: false,
      });
      // #3296: a part that a newer dev push replaced in its job group is cancelled while the run is not.
      expect({ id, superseded: ran("success", "cancelled") }).toEqual({ id, superseded: false });
      // #3296: a run no longer at dev's head skips its parts and its reporter, so it is not red; parts skipped because
      // the shard plan failed still reach the reporter, which reports them red.
      expect({ id, superseded: ran("success", "skipped", "false"), planFailed: ran("failure", "skipped", "") }).toEqual(
        {
          id,
          superseded: false,
          planFailed: true,
        },
      );
      expect({ id, merge: MERGE_CHECKS.includes(nameOf(id, job, event, false)) }).toEqual({ id, merge: false });
    }
  }
});

// #3296: a job group lets the LAST job to arrive win, so an older run whose platform jobs reach their group late (its
// macOS scope waited for a runner) would replace the newest head's waiting jobs. Those jobs skip on a dev push whose
// commit is no longer dev's head, read just before they would enter the group. The e2e parts have no group (#3870); they
// skip the same way, because the newer push's run carries the same commits and runs them.
test("a dev push no longer at dev's head skips its late jobs; other events are unaffected", async () => {
  const late = {
    "relay-e2e-part": "shard-plan",
    "web-e2e-shard": "shard-plan",
    "install-macos": "macos-scope",
    ios: "macos-scope",
    "desktop-macos": "macos-scope",
  } as const;
  const dev: Event = { github: { ...push.github, repository: "sisyphuslabs/doriterm" } };
  for (const [id, dep] of Object.entries(late)) {
    const job = ciJobs[id] as CiJob & { if?: string; needs?: string };
    expect({ id, needs: job.needs }).toEqual({ id, needs: dep });
    const runs = (current: string, event: Event = dev): boolean =>
      Boolean(evaluate(job.if ?? "", { contexts: { ...event, needs: { [dep]: { outputs: { current } } } } }));
    expect({ id, current: runs("true"), superseded: runs("false"), unknown: runs("") }).toEqual({
      id,
      current: true,
      superseded: false,
      unknown: true,
    });
    // The head step reports current=true on every other event, so pull requests and the nightly run as before; of the
    // macOS jobs only Desktop (macOS) runs on a pull request (#3330).
    const nightly: Event = {
      github: { event_name: "schedule", ref: "refs/heads/dev", repository: "sisyphuslabs/doriterm" },
    };
    const macos = dep === "macos-scope";
    expect({ id, nightly: runs("true", nightly), pr: runs("true", prEvent(false)) }).toEqual({
      id,
      nightly: true,
      pr: !macos || id === "desktop-macos",
    });
  }
  const ci = Bun.YAML.parse(readFileSync(join(DIR, "ci.yml"), "utf8")) as {
    jobs: Record<string, { outputs?: Record<string, string>; steps: { id?: string; run?: string }[] }>;
  };
  for (const dep of ["shard-plan", "macos-scope"]) {
    expect(ci.jobs[dep]?.outputs?.["current"]).toBe("${{ steps.head.outputs.current }}");
    expect(ci.jobs[dep]?.steps.find((step) => step.id === "head")?.run).toContain("commits/dev");
  }
  // The head step itself, run with a stand-in curl: the same commit is current, another is not, an API failure is current.
  const step = ci.jobs["shard-plan"]?.steps.find((s) => s.id === "head")?.run ?? "";
  const current = async (event: string, answer: string | null): Promise<string> => {
    const dir = (await Bun.$`mktemp -d`.text()).trim();
    try {
      await Bun.write(`${dir}/curl`, answer === null ? "#!/bin/sh\nexit 22\n" : `#!/bin/sh\nprintf '%s' '${answer}'\n`);
      await Bun.$`chmod +x ${dir}/curl`;
      const out = `${dir}/out`;
      await Bun.$`bash -e -c ${step}`
        .env({
          PATH: `${dir}:${process.env["PATH"] ?? ""}`,
          EVENT: event,
          GITHUB_REF: "refs/heads/dev",
          GITHUB_SHA: "aaa",
          GITHUB_API_URL: "https://api.invalid",
          GITHUB_REPOSITORY: "o/r",
          GH_TOKEN: "t",
          GITHUB_OUTPUT: out,
        })
        .quiet();
      return (await Bun.file(out).text()).trim();
    } finally {
      await Bun.$`rm -rf ${dir}`.quiet();
    }
  };
  expect(await current("push", "aaa")).toBe("current=true");
  expect(await current("push", "bbb")).toBe("current=false");
  expect(await current("push", null)).toBe("current=true");
  expect(await current("schedule", "bbb")).toBe("current=true");
});
