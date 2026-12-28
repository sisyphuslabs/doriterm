import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { patchBranch } from "../../.github/scripts/release-gate.ts";
import { evaluate, type Value } from "./gh-expression.ts";

type Step = { name?: string; id?: string; if?: string; run?: string; env?: Record<string, string> };
type Job = { if?: string; "runs-on"?: string; concurrency?: { group: string }; steps?: Step[] };
type Workflow = { on: { push?: { branches?: string[]; tags?: string[] } }; jobs: Record<string, Job> };

const DIR = join(import.meta.dir, "..", "..", ".github", "workflows");
const workflow = (file: string): Workflow => Bun.YAML.parse(readFileSync(join(DIR, file), "utf8")) as Workflow;
const jobs: Record<string, Job> = {
  ...workflow("ci.yml").jobs,
  ...workflow("from-zero.yml").jobs,
  "the Windows jobs it calls": workflow("windows-private-state.yml").jobs["windows-private-state"] ?? {},
};

const event = (event_name: string, ref: string): Record<string, Value> => ({
  github: { event_name, ref: `refs/heads/${ref}`, run_id: 7, run_attempt: 1, repository: "o/r", event: {} },
  vars: { DORITERM_CI_E2B: "on" },
  env: { FROM_FORK: "false" },
  matrix: { arch: "x64", shard: 1 },
  needs: {
    "macos-scope": { outputs: { current: "true", desktop: "true", ios: "true", install: "true" } },
    "shard-plan": { outputs: { current: "true" } },
    "relay-e2e-part": { result: "success" },
    "web-e2e-shard": { result: "success" },
  },
});
const devPush = event("push", "dev");
// The branch the tag's gate takes a run by hand from.
const byHand = event("workflow_dispatch", patchBranch("v1.2.3") ?? "");
const runs = (condition: string | undefined, contexts: Record<string, Value>): boolean =>
  Boolean(evaluate(condition ?? "true", { contexts }));

test("a run by hand on a release branch runs every job that a push to dev runs", () => {
  const left = Object.entries(jobs).map(([id, job]) => ({
    id,
    dev: runs(job.if, devPush),
    byHand: runs(job.if, byHand),
  }));
  expect(left.filter((job) => !job.dev || !job.byHand)).toEqual([]);
});

test("in those jobs it runs every step too, except the two that write dev's own record of times", () => {
  const steps = Object.values(jobs).flatMap((job) => job.steps ?? []);
  const differ = steps.filter(
    (step) => step.if?.includes("github.") === true && runs(step.if, devPush) !== runs(step.if, byHand),
  );
  expect(differ.map((step) => step.name)).toEqual([
    "Record the relay suite file times for the next runs",
    "Record the e2e file times for the next runs",
  ]);
});

// The E2B runners serve dev only: a job that asked for one would wait until it is cancelled.
test("its jobs ask for no E2B runner and wait in none of dev's queues", () => {
  for (const [id, job] of Object.entries(jobs)) {
    const runner = job["runs-on"]?.includes("${{") === true ? evaluate(job["runs-on"], { contexts: byHand }) : "";
    expect({ id, e2b: JSON.stringify(runner).includes("e2b") }).toEqual({ id, e2b: false });
    const group = job.concurrency === undefined ? "ci-7-none" : evaluate(job.concurrency.group, { contexts: byHand });
    expect({ id, group }).toEqual({ id, group: expect.stringMatching(/^ci-7-/) });
  }
});

test("its macOS jobs run on a Mac whatever the branch's last day changed", async () => {
  const step = jobs["macos-scope"]?.steps?.find(({ id }) => id === "scope");
  expect(evaluate(step?.env?.["BEFORE"] ?? "", { contexts: byHand })).toBeNull();
  // git and the scope script stand in for themselves: what counts is the commit the script would compare with.
  const script = `git() { echo yesterday; }; bun() { echo "before=$BEFORE"; }; ${step?.run ?? ""}`;
  const before = (ref: string) =>
    Bun.$`bash -e -c ${script}`
      .env({ ...process.env, EVENT: "workflow_dispatch", BEFORE: "", GITHUB_SHA: "a", GITHUB_REF: ref })
      .text();
  expect((await before("refs/heads/release/v1.2.3")).trim()).toBe("before=");
  expect(await before("refs/heads/dev")).toContain("before=yesterday");
});

const decided = (text: string | undefined): boolean => /\bneeds\./.test(text ?? "");

// The gate takes a green job for one that did its work, so a job that is left out has to be skipped as a whole. One that
// takes another runner, or drops its steps, because of what a job before it decided would be green without its work.
test("no job of CI or From zero is green in place of its work: what another job decides only skips it whole", () => {
  const stands = Object.entries(jobs).filter(
    ([, job]) => decided(job["runs-on"]) || (job.steps ?? []).some((step) => decided(step.if)),
  );
  expect(stands.map(([id]) => id)).toEqual([]);
});

test("a push to a release branch starts nothing, so it deploys nothing", () => {
  const started = readdirSync(DIR).filter((file) => {
    const push = workflow(file).on.push;
    if (push === undefined || (push.branches === undefined && push.tags !== undefined)) return false;
    return push.branches?.some((pattern) => new Bun.Glob(pattern).match("release/v1.2.3")) ?? true;
  });
  expect(started).toEqual([]);
});
