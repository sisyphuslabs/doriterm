import { expect, test } from "bun:test";
import {
  checkVerdict,
  type CiState,
  decide,
  type Facts,
  type Io,
  waitForCheck,
} from "../../.github/scripts/deploy-web-gate.ts";

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";

const ciRun: Facts = {
  event: "workflow_run",
  ref: "refs/heads/dev",
  production: false,
  smokeFail: false,
  head: HEAD,
  live: OLD,
  liveIsAncestor: true,
  webChanged: true,
};
const manual: Facts = { ...ciRun, event: "workflow_dispatch", production: true };
const kind = (facts: Facts): string => {
  const decision = decide(facts);
  return decision.kind === "deploy" ? `deploy ${decision.production ? "production" : "staging"}` : decision.kind;
};

test("CI's run on a dev push is a production candidate only forward, and only when the web build changed", () => {
  expect(kind(ciRun)).toBe("deploy production");
  expect(kind({ ...ciRun, live: null })).toBe("deploy production");
  expect(kind({ ...ciRun, live: HEAD })).toBe("skip");
  // #3103: an older commit's CI that starts or finishes after a newer commit went live never rolls production back.
  expect(kind({ ...ciRun, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...ciRun, webChanged: false })).toBe("skip");
});

// #3296: every dev push is on staging within minutes, whatever CI does with it.
test("a dev push and a labelled pull request deploy staging only, whatever production serves", () => {
  expect(kind({ ...ciRun, event: "push", liveIsAncestor: false })).toBe("deploy staging");
  expect(kind({ ...ciRun, event: "pull_request", production: true })).toBe("deploy staging");
});

// A commit that is not ready is not a failure: a refused run went red and paged duty as CI_RED.
test("a manual production run skips, never fails, when it would move production back; another branch is refused", () => {
  expect(kind(manual)).toBe("deploy production");
  expect(kind({ ...manual, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...manual, ref: "refs/heads/feature" })).toBe("refuse");
  expect(kind({ ...manual, production: false })).toBe("deploy staging");
  expect(kind({ ...manual, ref: "refs/heads/feature", production: false })).toBe("refuse");
});

test("a manual run whose staging smoke check fails on purpose never reaches production", () => {
  expect(kind({ ...manual, smokeFail: true })).toBe("deploy staging");
});

const state = (run: string | undefined, check: string | undefined, conclusion: string | null = null): CiState => ({
  run: run === undefined ? undefined : { status: run, conclusion: run === "completed" ? "cancelled" : null },
  check: check === undefined ? undefined : { status: check, conclusion },
});

test("production waits only for CI's Check job: its success passes, anything else that ends it is a skip", () => {
  expect(checkVerdict(state("in_progress", "completed", "success")).kind).toBe("pass");
  // The run itself may still be running its e2e and platform jobs, or have failed in one of them.
  expect(checkVerdict({ ...state("completed", "completed", "success") }).kind).toBe("pass");
  expect(checkVerdict(state("in_progress", "completed", "failure")).kind).toBe("fail");
  // A newer push cancelled the run before its Check passed: the newer commit carries this one.
  expect(checkVerdict(state("completed", undefined)).kind).toBe("fail");
  expect(checkVerdict(state("completed", "queued")).kind).toBe("fail");
  for (const waiting of [state(undefined, undefined), state("queued", undefined), state("in_progress", "queued")]) {
    expect(checkVerdict(waiting).kind).toBe("wait");
  }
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

const job = (status: string, conclusion: string | null = null) => ({ name: "Check", status, conclusion });
const MINUTE = 60_000;
const wait = { deadlineMs: 30 * MINUTE, intervalMs: MINUTE };

test("the check job reads the CI run's Check once a minute and passes the moment it succeeds", async () => {
  const { io, urls, clock } = virtual((url, now) =>
    url.endsWith("/actions/runs/77")
      ? { status: "in_progress", conclusion: null }
      : {
          jobs: [
            { name: "Web e2e", status: "queued" },
            now < 8 * MINUTE ? job("in_progress") : job("completed", "success"),
          ],
        },
  );
  const verdict = await waitForCheck(io, { repository: "o/r", token: "t", runId: "77", sha: HEAD }, wait);
  expect(verdict.kind).toBe("pass");
  expect(clock()).toBe(8 * MINUTE);
  expect(urls.filter((url) => url.includes("/jobs?filter=latest"))).toHaveLength(9);
});

test("without a run id the check job finds CI's newest dev push run for the commit, waiting until CI has one", async () => {
  const { io, urls } = virtual((url, now) =>
    url.includes("/workflows/ci.yml/runs?")
      ? { workflow_runs: now < 2 * MINUTE ? [] : [{ id: 91, status: "in_progress", conclusion: null }] }
      : { jobs: [job("completed", "success")] },
  );
  const verdict = await waitForCheck(io, { repository: "o/r", token: "t", runId: "", sha: HEAD }, wait);
  expect(verdict.kind).toBe("pass");
  expect(urls.at(-2)).toContain(`head_sha=${HEAD}&event=push`);
  expect(urls.at(-1)).toContain("/actions/runs/91/jobs?filter=latest");
});

test("a Check that never finishes within the wait is a skip, not a red run, and stops reading at the deadline", async () => {
  const { io, clock } = virtual((url) =>
    url.endsWith("/actions/runs/77") ? { status: "queued", conclusion: null } : { jobs: [] },
  );
  const verdict = await waitForCheck(io, { repository: "o/r", token: "t", runId: "77", sha: HEAD }, wait);
  expect(verdict.kind).toBe("fail");
  expect(verdict.reason).toContain("a later run carries it");
  expect(clock()).toBe(30 * MINUTE);
});

test("an Actions API error fails the check job instead of passing or skipping silently", async () => {
  const io: Io = {
    now: () => 0,
    sleep: async () => {},
    fetch: async () => new Response("rate limited", { status: 403 }),
  };
  expect(waitForCheck(io, { repository: "o/r", token: "t", runId: "77", sha: HEAD }, wait)).rejects.toThrow("403");
});
