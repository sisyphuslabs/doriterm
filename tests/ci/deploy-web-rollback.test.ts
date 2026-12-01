import { expect, test } from "bun:test";
import type { Io } from "../../.github/scripts/deploy-web-gate.ts";
import {
  activeVersion,
  awaitLive,
  openIssue,
  type Rollback,
  rollbackIssue,
} from "../../.github/scripts/deploy-web-rollback.ts";

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";

test("the version a smoke check rolls back to is the one taking all, else most, of the traffic", () => {
  expect(activeVersion({ versions: [{ version_id: "a", percentage: 100 }] })).toBe("a");
  expect(
    activeVersion({
      versions: [
        { version_id: "small", percentage: 10 },
        { version_id: "big", percentage: 90 },
      ],
    }),
  ).toBe("big");
  expect(activeVersion({})).toBe("");
});

test("after a rollback the origin is read until it names the previous commit, on a virtual clock", async () => {
  let clock = 0;
  const served = (): string => (clock < 30_000 ? HEAD : OLD);
  const io: Io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async () => Response.json({ sha: served() }),
  };
  const timing = { deadlineMs: 180_000, intervalMs: 10_000 };
  expect(await awaitLive(io, "https://staging.example", OLD, timing)).toBe(true);
  expect(clock).toBe(30_000);
  clock = 0;
  const stuck: Io = { ...io, fetch: async () => Response.json({ sha: HEAD }) };
  expect(await awaitLive(stuck, "https://staging.example", OLD, timing)).toBe(false);
  expect(clock).toBe(180_000);
});

const rollback: Rollback = {
  stage: "staging",
  origins: ["https://staging.example", "https://staging-2.example"],
  head: HEAD,
  previous: OLD,
  rollbackOutcome: "success",
  runUrl: "https://github.com/o/r/actions/runs/5",
  forced: false,
};

test("the issue names the commit, the run, and whether the previous build is live again", () => {
  const restored = rollbackIssue(rollback, true);
  expect(restored.title).toBe(`Deploy web: staging smoke check failed for ${HEAD.slice(0, 12)}, rolled back`);
  expect(restored.body).toContain(rollback.runUrl);
  expect(restored.body).toContain(`(${OLD}) is live again on https://staging.example and https://staging-2.example`);
  const failed = rollbackIssue({ ...rollback, rollbackOutcome: "failure" }, false);
  expect(failed.title).toEndWith(", rollback NOT confirmed");
  expect(failed.body).toContain("may still serve");
  expect(rollbackIssue({ ...rollback, rollbackOutcome: "" }, false).body).toContain("no previous version was recorded");
  expect(rollbackIssue({ ...rollback, previous: "" }, false).body).toContain("no previous commit was recorded");
  expect(rollbackIssue({ ...rollback, forced: true }, true).title).toEndWith("(forced by a manual run), rolled back");
});

test("the issue is opened through the Issues API with the run's token", async () => {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const io: Io = {
    now: () => 0,
    sleep: async () => {},
    fetch: async (url, init) => {
      sent.push({ url, init });
      return Response.json({ html_url: "https://github.com/o/r/issues/9" }, { status: 201 });
    },
  };
  const issue = rollbackIssue(rollback, true);
  expect(await openIssue(io, "o/r", "token", issue)).toBe("https://github.com/o/r/issues/9");
  expect(sent[0]?.url).toBe("https://api.github.com/repos/o/r/issues");
  expect(sent[0]?.init?.method).toBe("POST");
  expect(new Headers(sent[0]?.init?.headers).get("authorization")).toBe("Bearer token");
  expect(JSON.parse(String(sent[0]?.init?.body))).toEqual(issue);
});
