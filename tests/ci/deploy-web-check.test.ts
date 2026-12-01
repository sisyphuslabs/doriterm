import { expect, test } from "bun:test";
import { checkVerdict, type CiState, headVerdict, waitForCheck } from "../../.github/scripts/deploy-web-check.ts";
import type { Io } from "../../.github/scripts/deploy-web-gate.ts";

const HEAD = "2222222222222222222222222222222222222222";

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

/** An Io whose every fetch answers with one status and body. */
const answering = (status: number, body: string): Io => ({
  now: () => 0,
  sleep: async () => {},
  fetch: async () => new Response(body, { status }),
});
// #3296: production's group keeps one waiting job, the last to arrive; an older commit's run arriving late must not
// replace the newest one's, so a candidate that is no longer dev's head steps aside.
test("a passed candidate deploys only while it is dev's head; an unreadable head lets it go ahead", async () => {
  const target = { repository: "o/r", token: "t", runId: "77", sha: HEAD };
  const pass = { kind: "pass", reason: "CI's Check job passed" } as const;
  expect((await headVerdict(answering(200, HEAD), target, pass)).kind).toBe("pass");
  const newer = await headVerdict(answering(200, "3333333333333333333333333333333333333333"), target, pass);
  expect(newer.kind).toBe("fail");
  expect(newer.reason).toContain("dev's head is now 3333");
  expect((await headVerdict(answering(502, "bad gateway"), target, pass)).kind).toBe("pass");
  const failing: Io = { now: () => 0, sleep: async () => {}, fetch: async () => Promise.reject(new Error("down")) };
  expect((await headVerdict(failing, target, pass)).kind).toBe("pass");
  const red = { kind: "fail", reason: "CI's Check job ended failure" } as const;
  expect(await headVerdict(answering(200, HEAD), target, red)).toEqual(red);
});
