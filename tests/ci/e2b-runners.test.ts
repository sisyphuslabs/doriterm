import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { routedJob, RUNNER_LABELS, runnerName } from "../../.github/e2b/naming.ts";
import { evaluate, type Value } from "./gh-expression.ts";

type Job = { "runs-on"?: string; strategy?: { matrix?: { shard?: number[] } } };

const ci = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, "..", "..", ".github", "workflows", "ci.yml"), "utf8"),
) as { jobs: Record<string, Job> };

// Each Linux job of ci.yml and the name its E2B runner and sandbox carry (doriterm#3257).
const ROUTED: Record<string, (shard: number | undefined) => string> = {
  check: () => "check",
  "skill-doriterm-ultimate": () => "skill-doriterm-ultimate",
  "install-linux": () => "install-linux",
  "macos-scope": () => "macos-scope",
  "shard-plan": () => "shard-plan",
  "relay-e2e-part": (shard) => `relay-e2e-${shard}`,
  "relay-e2e": () => "relay-e2e",
  "web-e2e-shard": (shard) => `web-e2e-${shard}`,
  "web-e2e": () => "web-e2e",
  android: () => "android",
  desktop: () => "desktop",
};

const RUN_ID = "4242";
const ON = { DORITERM_CI_E2B: "on" };

const jobOf = (id: string): Job => {
  const job = ci.jobs[id];
  if (job === undefined) throw new Error(`ci.yml has no job ${id}`);
  return job;
};
const shards = (job: Job): (number | undefined)[] => job.strategy?.matrix?.shard ?? [undefined];
const runsOn = (job: Job, github: Record<string, Value>, vars: Record<string, Value>, shard?: number): Value =>
  evaluate(job["runs-on"] ?? "", {
    contexts: {
      github: { run_id: RUN_ID, run_attempt: "1", ...github },
      vars,
      matrix: shard === undefined ? {} : { shard },
    },
  });

test("a dev push, the nightly and a manual run on dev run each Linux job on its own E2B runner, labelled with that job", () => {
  const events = [
    { event_name: "push", ref: "refs/heads/dev" },
    { event_name: "schedule", ref: "refs/heads/dev" },
    // Only someone who can write to the repository can start a manual run, and on dev it runs dev's own workflow.
    { event_name: "workflow_dispatch", ref: "refs/heads/dev" },
  ];
  for (const [id, name] of Object.entries(ROUTED)) {
    for (const shard of shards(jobOf(id))) {
      for (const github of events) {
        const labels = runsOn(jobOf(id), github, ON, shard);
        const job = name(shard);
        expect({ id, event: github.event_name, labels }).toEqual({
          id,
          event: github.event_name,
          labels: [...RUNNER_LABELS, `doriterm-ci-${RUN_ID}-${job}`],
        });
        expect(routedJob(Array.isArray(labels) ? labels.map(String) : [])).toEqual({
          runId: RUN_ID,
          job,
          label: `doriterm-ci-${RUN_ID}-${job}`,
        });
      }
    }
  }
});

// Where a job runs when E2B does not take it (#3832, #2689): InstaBox, sized by what the job runs, for dev's own events,
// a manual run and a pull request a team member opened from this repository; GitHub's runners for anyone else. Check,
// the e2e shards and Desktop take the largest box (8 vCPU / 16 GiB). The planners and the summaries of the sharded
// suites read and write a few files in under a minute, where a box's start would cost more than the job, and Android
// runs only on the push to dev (E2B) and needs the Android SDK GitHub's image carries: those keep ubuntu-latest.
const INSTABOX: Record<string, string> = {
  check: "instabox-large",
  "skill-doriterm-ultimate": "instabox-medium",
  "install-linux": "instabox-small",
  "macos-scope": "ubuntu-latest",
  "shard-plan": "ubuntu-latest",
  "relay-e2e-part": "instabox-large",
  "relay-e2e": "ubuntu-latest",
  "web-e2e-shard": "instabox-large",
  "web-e2e": "ubuntu-latest",
  android: "ubuntu-latest",
  desktop: "instabox-large",
};
const withoutE2b = (id: string): string => INSTABOX[id] ?? `no size for ${id}`;
const REPOSITORY = "sisyphuslabs/doriterm";
const pullRequest = (full_name: string | null, author_association: string): Record<string, Value> => ({
  event_name: "pull_request",
  ref: "refs/pull/7/merge",
  repository: REPOSITORY,
  event: { pull_request: { head: { repo: { full_name } }, author_association } },
});

test("every routed job names where it runs without E2B", () => {
  expect(Object.keys(INSTABOX).toSorted()).toEqual(Object.keys(ROUTED).toSorted());
});

// The repository is public: a fork's pull request, a merge group (which can carry one) or an unknown head must never
// reach a self-hosted runner.
test("a fork's pull request, an outside author, a merge group and pull_request_target stay on ubuntu-latest", () => {
  const cases: Record<string, Value>[] = [
    { event_name: "pull_request", ref: "refs/pull/7/merge" },
    pullRequest("someone/doriterm", "MEMBER"),
    pullRequest(null, "OWNER"),
    pullRequest(REPOSITORY, "COLLABORATOR"),
    pullRequest(REPOSITORY, "CONTRIBUTOR"),
    pullRequest(REPOSITORY, "NONE"),
    { event_name: "pull_request_target", ref: "refs/heads/dev", repository: REPOSITORY },
    { event_name: "merge_group", ref: "refs/heads/gh-readonly-queue/dev/x", repository: REPOSITORY },
  ];
  for (const id of Object.keys(ROUTED)) {
    for (const shard of shards(jobOf(id))) {
      for (const github of cases) {
        for (const vars of [ON, {}]) {
          expect({ id, github, runner: runsOn(jobOf(id), github, vars, shard) }).toEqual({
            id,
            github,
            runner: "ubuntu-latest",
          });
        }
      }
    }
  }
});

test("a team member's pull request from this repository, other branches and the E2B kill switch run on InstaBox", () => {
  const cases: { github: Record<string, Value>; vars: Record<string, Value> }[] = [
    { github: pullRequest(REPOSITORY, "OWNER"), vars: ON },
    { github: pullRequest(REPOSITORY, "MEMBER"), vars: ON },
    { github: { event_name: "push", ref: "refs/heads/feature" }, vars: ON },
    { github: { event_name: "workflow_dispatch", ref: "refs/heads/feature" }, vars: ON },
    { github: { event_name: "workflow_dispatch", ref: "refs/heads/dev" }, vars: { DORITERM_CI_E2B: "off" } },
    { github: { event_name: "push", ref: "refs/heads/dev" }, vars: { DORITERM_CI_E2B: "off" } },
    { github: { event_name: "schedule", ref: "refs/heads/dev" }, vars: {} },
  ];
  for (const id of Object.keys(ROUTED)) {
    for (const shard of shards(jobOf(id))) {
      for (const { github, vars } of cases) {
        expect({ id, github, vars, runner: runsOn(jobOf(id), github, vars, shard) }).toEqual({
          id,
          github,
          vars,
          runner: withoutE2b(id),
        });
      }
    }
  }
});

// No dispatcher serves a re-run attempt: e2b-runners.yml starts on workflow_run `requested`, which GitHub does not send
// for a re-run, and the dispatcher outside Actions drops a run once it completes. A re-run that asked for an E2B runner
// waited for ever and, in a group shared across dev pushes, held every newer push's copy of its job (doriterm#3687).
// It takes an InstaBox box instead, which needs no dispatcher.
test("a re-run attempt asks for InstaBox, whatever the hosted dispatcher switch says", () => {
  for (const event_name of ["push", "schedule", "workflow_dispatch"]) {
    const rerun = { event_name, ref: "refs/heads/dev", run_attempt: "2" };
    for (const id of Object.keys(ROUTED)) {
      for (const shard of shards(jobOf(id))) {
        for (const vars of [ON, { ...ON, DORITERM_E2B_HOSTED_DISPATCH: "on" }]) {
          expect({ id, shard, event_name, vars, runner: runsOn(jobOf(id), rerun, vars, shard) }).toEqual({
            id,
            shard,
            event_name,
            vars,
            runner: withoutE2b(id),
          });
        }
      }
    }
  }
});

test("no Linux job of ci.yml is left on a hard-coded ubuntu-latest", () => {
  const fixed = Object.entries(ci.jobs).filter(([, job]) => job["runs-on"] === "ubuntu-latest");
  expect(fixed.map(([id]) => id)).toEqual([]);
});

test("a re-run attempt registers its runner under a name of its own", () => {
  const routed = { runId: RUN_ID, job: "web-e2e-3", label: `doriterm-ci-${RUN_ID}-web-e2e-3` };
  expect([runnerName(routed, 1), runnerName(routed, 2)]).toEqual([
    `e2b-doriterm-${RUN_ID}-web-e2e-3`,
    `e2b-doriterm-${RUN_ID}-web-e2e-3-a2`,
  ]);
});
