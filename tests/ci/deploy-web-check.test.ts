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
function virtual(
  answer: (url: string, clock: number) => unknown,
  raw: (url: string) => Response | undefined = () => undefined,
): { io: Io; urls: string[]; clock: () => number } {
  let clock = 0;
  const urls: string[] = [];
  const io: Io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (url) => {
      urls.push(url);
      return raw(url) ?? Response.json(answer(url, clock));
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

const NEWER = "3333333333333333333333333333333333333333";
/** dev's head is `head` (status and body as given); the head's CI run has a Check in `headCheck`'s state. */
function devAt(
  head: { status: number; body: string } | Error,
  headCheck: ReturnType<typeof job> | Error = job("in_progress"),
) {
  return virtual(
    (url) => {
      if (url.endsWith("/commits/dev")) {
        if (head instanceof Error) throw head;
        return undefined;
      }
      if (headCheck instanceof Error) throw headCheck;
      return url.includes("/workflows/ci.yml/runs?")
        ? { workflow_runs: [{ id: 92, status: "in_progress", conclusion: null }] }
        : { jobs: [headCheck] };
    },
    (url) =>
      url.endsWith("/commits/dev") && !(head instanceof Error)
        ? new Response(head.body, { status: head.status })
        : undefined,
  );
}
// #3296: production's group keeps one waiting job, the last to arrive; a candidate that is no longer dev's head steps
// aside when the head's Check already passed, since the head's own run deploys it. #3533: it never waits on a head whose
// Check is pending; under a busy dev every green commit deferred to the next one and production starved.
test("a passed candidate steps aside only for a newer dev head whose Check already passed", async () => {
  const target = { repository: "o/r", token: "t", runId: "77", sha: HEAD };
  const pass = { kind: "pass", reason: "CI's Check job passed" } as const;
  const verdict = async (...args: Parameters<typeof devAt>) => {
    const { io, urls } = devAt(...args);
    return { kind: (await headVerdict(io, target, pass)).kind, urls };
  };
  const passed = await verdict({ status: 200, body: NEWER }, job("completed", "success"));
  expect(passed.kind).toBe("fail");
  expect(passed.urls[0]).toBe("https://api.github.com/repos/o/r/commits/dev");
  expect(passed.urls[1]).toContain(`head_sha=${NEWER}&event=push`);
  // The newer head's Check is still queued or running: this commit deploys now; the forward-only gate under the
  // production lock lets the head replace it once its own Check passes.
  expect((await verdict({ status: 200, body: NEWER }, job("in_progress"))).kind).toBe("pass");
  expect((await verdict({ status: 200, body: NEWER }, job("queued"))).kind).toBe("pass");
  // The newer head's Check failed or was cancelled: this commit is the newest that passed, so it deploys.
  expect((await verdict({ status: 200, body: NEWER }, job("completed", "failure"))).kind).toBe("pass");
  expect((await verdict({ status: 200, body: NEWER }, job("completed", "cancelled"))).kind).toBe("pass");
  expect((await verdict({ status: 200, body: HEAD })).kind).toBe("pass");
  // Anything unreadable lets the candidate go ahead: an error, a non-SHA body, the head's CI.
  expect((await verdict({ status: 502, body: NEWER })).kind).toBe("pass");
  expect((await verdict({ status: 200, body: "<html>" })).kind).toBe("pass");
  expect((await verdict(new Error("down"))).kind).toBe("pass");
  expect((await verdict({ status: 200, body: NEWER }, new Error("down"))).kind).toBe("pass");
  const red = { kind: "fail", reason: "CI's Check job ended failure" } as const;
  expect(await headVerdict(devAt({ status: 200, body: HEAD }).io, target, red)).toEqual(red);
});
