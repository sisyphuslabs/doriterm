import { expect, test } from "bun:test";
import { checkVerdict, type CiState, nextStep, waitForCheck } from "../../.github/scripts/deploy-web-check.ts";
import type { Io } from "../../.github/scripts/deploy-web-gate.ts";

const HEAD = "2222222222222222222222222222222222222222";

/** A run with these jobs: a job's status, or its conclusion once it has completed. */
const state = (run: string | undefined, jobs: Record<string, string> = {}): CiState => ({
  run: run === undefined ? undefined : { status: run, conclusion: run === "completed" ? "failure" : null },
  jobs: Object.fromEntries(
    Object.entries(jobs).map(([name, now]) => [
      name,
      ["queued", "in_progress"].includes(now)
        ? { status: now, conclusion: null }
        : { status: "completed", conclusion: now },
    ]),
  ),
});

const verdict = (run: string | undefined, jobs?: Record<string, string>) => checkVerdict(state(run, jobs)).kind;

test("production waits for CI's Check and Web e2e: both must pass, and anything else that ends one is a skip", () => {
  // The rest of the run may still go on, or have failed in a relay or platform job.
  expect(verdict("in_progress", { Check: "success", "Web e2e": "success", Desktop: "in_progress" })).toBe("pass");
  expect(verdict("completed", { Check: "success", "Web e2e": "success", Desktop: "failure" })).toBe("pass");
  // d7ff730a7 went to production minutes before its Web e2e failed (#5173).
  expect(verdict("in_progress", { Check: "success", "Web e2e": "in_progress" })).toBe("wait");
  expect(verdict("in_progress", { Check: "success" })).toBe("wait");
  expect(verdict("in_progress", { Check: "success", "Web e2e": "failure" })).toBe("fail");
  expect(verdict("in_progress", { Check: "failure", "Web e2e": "in_progress" })).toBe("fail");
  // CI leaves Web e2e out for a commit that is no longer dev's newest: the newer one carries it.
  expect(verdict("in_progress", { Check: "success", "Web e2e": "skipped" })).toBe("fail");
  // The run ended before both had: nothing more will come.
  expect(verdict("completed")).toBe("fail");
  expect(verdict("completed", { Check: "success", "Web e2e": "queued" })).toBe("fail");
  for (const waiting of [verdict(undefined), verdict("queued"), verdict("in_progress", { Check: "queued" })])
    expect(waiting).toBe("wait");
});

/** An Io on a virtual clock: sleep advances it, and each fetch answers from the scripted Actions API. */
function virtual(answer: (url: string, clock: number) => unknown): { io: Io; urls: string[]; clock: () => number } {
  let clock = 0;
  const urls: string[] = [];
  const io: Io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (url) => {
      urls.push(url);
      return Response.json(answer(url, clock));
    },
  };
  return { io, urls, clock: () => clock };
}

const job = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });
const PASSED = [job("Check", "completed", "success"), job("Web e2e", "completed", "success")];
const MINUTE = 60_000;
const wait = { deadlineMs: 30 * MINUTE, intervalMs: MINUTE };
const target = { repository: "o/r", token: "t", sha: HEAD };
const ciIs = (status: string) => ({ workflow_runs: [{ id: 77, status, conclusion: null }] });

test("the check job reads the CI run's jobs once a minute and passes the moment both have succeeded", async () => {
  const { io, urls, clock } = virtual((url, now) =>
    url.includes("/workflows/ci.yml/runs?")
      ? ciIs("in_progress")
      : {
          jobs: [
            now < 5 * MINUTE ? job("Check", "in_progress") : job("Check", "completed", "success"),
            now < 8 * MINUTE ? job("Web e2e", "in_progress") : job("Web e2e", "completed", "success"),
          ],
        },
  );
  const ended = await waitForCheck(io, target, wait);
  expect(ended.kind).toBe("pass");
  expect(clock()).toBe(8 * MINUTE);
  expect(urls.filter((url) => url.includes("/jobs?filter=latest"))).toHaveLength(9);
});

test("the check job finds CI's newest dev push run for the commit, waiting until CI has one", async () => {
  const { io, urls } = virtual((url, now) =>
    url.includes("/workflows/ci.yml/runs?")
      ? { workflow_runs: now < 2 * MINUTE ? [] : [{ id: 91, status: "in_progress", conclusion: null }] }
      : { jobs: PASSED },
  );
  const ended = await waitForCheck(io, target, wait);
  expect(ended.kind).toBe("pass");
  expect(urls.at(-2)).toContain(`head_sha=${HEAD}&event=push`);
  expect(urls.at(-1)).toContain("/actions/runs/91/jobs?filter=latest");
});

test("jobs that never finish within the wait are a skip, not a red run, and stops reading at the deadline", async () => {
  const { io, clock } = virtual((url) => (url.includes("/workflows/ci.yml/runs?") ? ciIs("queued") : { jobs: [] }));
  const ended = await waitForCheck(io, target, wait);
  expect(ended.kind).toBe("fail");
  expect(ended.reason).toContain("a later run carries it");
  // A job run again to green starts no deploy, so the run says what does (#5147).
  expect(nextStep(ended)).toContain("Start Deploy web on dev by hand");
  expect(clock()).toBe(30 * MINUTE);
});

test("an Actions API error fails the check job instead of passing or skipping silently", async () => {
  const io: Io = {
    now: () => 0,
    sleep: async () => {},
    fetch: async () => new Response("rate limited", { status: 403 }),
  };
  expect(waitForCheck(io, target, wait)).rejects.toThrow("403");
});
