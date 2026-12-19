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
): { io: Io; urls: string[]; posts: { url: string; body: unknown }[]; clock: () => number } {
  let clock = 0;
  const urls: string[] = [];
  const posts: { url: string; body: unknown }[] = [];
  const io: Io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (url, init) => {
      urls.push(url);
      if (init?.method === "POST") posts.push({ url, body: await new Response(init.body).json() });
      return raw(url) ?? Response.json(answer(url, clock));
    },
  };
  return { io, urls, posts, clock: () => clock };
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
  await expect(waitForCheck(io, { repository: "o/r", token: "t", runId: "77", sha: HEAD }, wait)).rejects.toThrow(
    "403",
  );
});

const NEWER = "3333333333333333333333333333333333333333";
const named = (name: string, jobStatus: string, conclusion: string | null = null) => ({
  name,
  status: jobStatus,
  conclusion,
});
const DISPATCH = "https://api.github.com/repos/o/r/actions/workflows/deploy-web.yml/dispatches";
interface DeployRun {
  readonly id: number;
  readonly event: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly jobs: readonly { name: string; status: string; conclusion: string | null }[];
}
/**
 * dev's head is `head` (status and body as given); the head's CI run has a Check in `headCheck`'s state; Deploy web's
 * runs for the head commit are `deployRuns` (the API filters them by the event asked for), and a dispatch answers
 * `dispatched`.
 */
function devAt(
  head: { status: number; body: string } | Error,
  headCheck: ReturnType<typeof job> | Error = job("in_progress"),
  deployRuns: readonly DeployRun[] = [],
  dispatched = 204,
) {
  return virtual(
    (url) => {
      if (url.endsWith("/commits/dev")) {
        if (head instanceof Error) throw head;
        return undefined;
      }
      if (url.includes("/workflows/deploy-web.yml/runs?")) {
        const event = new URL(url).searchParams.get("event");
        return { workflow_runs: deployRuns.filter((run) => event === null || run.event === event) };
      }
      const deployRun = deployRuns.find((run) => url.includes(`/actions/runs/${run.id}/jobs?`));
      if (deployRun !== undefined) return { jobs: deployRun.jobs };
      if (headCheck instanceof Error) throw headCheck;
      return url.includes("/workflows/ci.yml/runs?")
        ? { workflow_runs: [{ id: 92, status: "in_progress", conclusion: null }] }
        : { jobs: [headCheck] };
    },
    (url) => {
      if (url === DISPATCH) return new Response(null, { status: dispatched });
      return url.endsWith("/commits/dev") && !(head instanceof Error)
        ? new Response(head.body, { status: head.status })
        : undefined;
    },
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

// #3533, 12-05 19:07-19:25Z: a6e878d6's and 697757c5's runs stepped aside for 5473fc66, whose Check had passed, but
// nothing deployed 5473fc66: its push run (staging only) was cancelled, CI's in_progress event never started a run
// for it, and CI's completed event waits for the whole CI run. A run that steps aside hands production to the head.
test("a run that steps aside for the head makes sure a production run for the head is live", async () => {
  const target = { repository: "o/r", token: "t", runId: "77", sha: HEAD };
  const pass = { kind: "pass", reason: "CI's Check job passed" } as const;
  const passed = job("completed", "success");
  const devHead = { status: 200, body: NEWER };
  const pushCancelled: DeployRun = {
    id: 501,
    event: "push",
    status: "completed",
    conclusion: "cancelled",
    jobs: [named("Gate", "completed", "success"), named("Staging", "completed", "cancelled")],
  };
  const manual = (runStatus: string, conclusion: string | null, jobs: DeployRun["jobs"]): DeployRun => ({
    id: 502,
    event: "workflow_dispatch",
    status: runStatus,
    conclusion,
    jobs,
  });
  const covers = async (run: DeployRun) => {
    const { io, posts } = devAt(devHead, passed, [pushCancelled, run]);
    return { kind: (await headVerdict(io, target, pass)).kind, posts: posts.length };
  };

  // The observed sequence: no live production run for the head, so this run starts one on dev and steps aside.
  const orphan = devAt(devHead, passed, [pushCancelled]);
  expect((await headVerdict(orphan.io, target, pass)).kind).toBe("fail");
  expect(orphan.posts).toEqual([{ url: DISPATCH, body: { ref: "dev", inputs: { production: "true" } } }]);

  // A manual run for the head that is still on its way to production, or deployed it: nothing more is started.
  const live = await Promise.all(
    [
      manual("queued", null, []),
      manual("in_progress", null, [named("Gate", "in_progress")]),
      manual("waiting", null, [named("CI's Check", "completed", "success"), named("Production", "waiting")]),
      manual("completed", "success", [
        named("CI's Check", "completed", "success"),
        named("Production", "completed", "success"),
      ]),
    ].map(covers),
  );
  for (const run of live) expect(run).toEqual({ kind: "fail", posts: 0 });

  // A manual run that does not deploy production does not count, whatever its run conclusion: a new one starts.
  const skipped = [named("CI's Check", "completed", "skipped"), named("Production", "completed", "skipped")];
  const dead = await Promise.all(
    [
      // Staging only, still deploying staging: the gate already skipped Check and Production.
      manual("in_progress", null, [named("Staging", "in_progress"), ...skipped]),
      // Staging only, done: success with Production skipped.
      manual("completed", "success", [named("Staging", "completed", "success"), ...skipped]),
      // Its Check gave up (passed=false): success with Production skipped.
      manual("completed", "success", [
        named("CI's Check", "completed", "success"),
        named("Production", "completed", "skipped"),
      ]),
      manual("completed", "cancelled", [named("Production", "completed", "cancelled")]),
      manual("completed", "failure", [named("Production", "completed", "failure")]),
    ].map(covers),
  );
  for (const run of dead) expect(run).toEqual({ kind: "fail", posts: 1 });

  // When no run can be started for the head, this commit deploys after all rather than leave production behind.
  const refused = devAt(devHead, passed, [pushCancelled], 403);
  expect((await headVerdict(refused.io, target, pass)).kind).toBe("pass");
});
