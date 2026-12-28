import { expect, test } from "bun:test";
import { coverage, type Run, type RunJob, statusOf } from "../../.github/scripts/platform-coverage.ts";

const ran = (name: string, conclusion = "success"): RunJob => ({ name, conclusion, stepsRan: true });
const waitedOut = (name: string): RunJob => ({ name, conclusion: "cancelled", stepsRan: false });
const run = (id: number, jobs: RunJob[]): Run => ({ id, sha: `sha${id}`, url: `https://run/${id}`, jobs });

// Dev runs of 2026-12-16 20:03-20:04Z: 9a67923c's Desktop (macOS) was replaced, and a21b2660's run 18 s later ran it.
test("each earlier commit whose platform job was replaced is covered by the run that completed it", () => {
  const head = run(3, [ran("Check"), ran("Desktop (macOS)", "failure"), ran("iOS")]);
  const earlier = [
    run(2, [ran("Check"), waitedOut("Desktop (macOS)"), ran("iOS")]),
    run(1, [ran("Check"), waitedOut("Desktop (macOS)"), ran("iOS")]),
    run(0, [ran("Check"), ran("Desktop (macOS)"), ran("iOS")]),
  ];
  expect(coverage(head, earlier)).toEqual([
    { sha: "sha2", job: "Desktop (macOS)", coveredBy: 3, url: "https://run/3", conclusion: "failure" },
    { sha: "sha1", job: "Desktop (macOS)", coveredBy: 3, url: "https://run/3", conclusion: "failure" },
  ]);
});

test("the walk stops at the first earlier run whose job was not replaced: ran, or cancelled mid-run", () => {
  const head = run(9, [ran("Windows private state (x64)")]);
  for (const stop of [
    ran("Windows private state (x64)"),
    { ...waitedOut("Windows private state (x64)"), stepsRan: true },
  ]) {
    expect(coverage(head, [run(8, [stop]), run(7, [waitedOut("Windows private state (x64)")])])).toEqual([]);
  }
});

test("a run that skipped the job is stepped over: it is not marked, and a replaced one before it is covered", () => {
  const skipped: RunJob = { name: "iOS", conclusion: "skipped", stepsRan: false };
  const earlier = [run(3, [skipped]), run(2, [waitedOut("iOS")]), run(1, [ran("iOS")]), run(0, [waitedOut("iOS")])];
  expect(coverage(run(4, [ran("iOS")]), earlier)).toEqual([
    { sha: "sha2", job: "iOS", coveredBy: 4, url: "https://run/4", conclusion: "success" },
  ]);
});

test("only a completed platform job covers anything: not Check, not one still cancelled itself", () => {
  const earlier = [run(1, [waitedOut("Check"), waitedOut("iOS")])];
  expect(coverage(run(2, [ran("Check"), waitedOut("iOS")]), earlier)).toEqual([]);
});

test("the status names the job and the covering run, and is red when that run's job failed", () => {
  const mark = { sha: "a", job: "iOS", coveredBy: 42, url: "https://run/42", conclusion: "failure" };
  expect(statusOf(mark)).toEqual({
    state: "failure",
    context: "Platform coverage / iOS",
    description: "Replaced by a newer push; iOS ran in run 42: failure",
    target_url: "https://run/42",
  });
  expect(statusOf({ ...mark, conclusion: "success" }).state).toBe("success");
});
