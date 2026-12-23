import { expect, test } from "bun:test";
import { pendingNotices } from "../src/main/update-notices.ts";
import type { UpdateNotice } from "../src/shared/update.ts";

const refused: UpdateNotice = { kind: "no-space", version: "0.2.0", needsMb: 778, freeMb: 500, drive: "C:" };
const ready: UpdateNotice = { kind: "ready", version: "0.2.0", automatic: true };
const postponed: UpdateNotice = { kind: "postponed", version: "0.2.0" };

test("what came of the last update is not lost when the next step is raised before the page loads", () => {
  let calls = 0;
  const notices = pendingNotices(() => calls++);
  notices.atLaunch(refused);
  notices.notify(ready);
  const before = calls;
  expect(notices.take()).toEqual(refused);
  expect(calls).toBe(before + 1);
  expect(notices.take()).toEqual(ready);
  expect(notices.take()).toBeNull();
  expect(calls).toBe(before + 1);
});

test("of the steps only the latest is shown, and a start with nothing to say says nothing", () => {
  let calls = 0;
  const notices = pendingNotices(() => calls++);
  notices.atLaunch(undefined);
  expect([calls, notices.take()]).toEqual([0, null]);
  notices.notify(ready);
  notices.notify(postponed);
  expect(notices.take()).toEqual(postponed);
  expect(notices.take()).toBeNull();
});
