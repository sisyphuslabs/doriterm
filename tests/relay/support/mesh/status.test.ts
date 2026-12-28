import { expect, test } from "bun:test";
import { statusFrom } from "./status.ts";

const printed = (budget: unknown, notices: unknown = []) => ({
  exit: 0,
  stderr: "",
  stdout: JSON.stringify({ sync: "ok", members: [], budget, notices }),
});

test("the budget's halvedUntil is read as the host prints it: an ISO time while halved, null while whole", () => {
  const halved = statusFrom("a", printed({ waiting: 0, halvedUntil: "2026-11-04T12:30:00.000Z" })).halvedUntil;
  const whole = statusFrom("a", printed({ waiting: 0, halvedUntil: null })).halvedUntil;
  expect([halved, whole]).toEqual(["2026-11-04T12:30:00.000Z", null]);
});

test("standing notices are read with the stable id and fields the host recorded", () => {
  const notice = {
    id: "notice-1",
    hostId: "h".repeat(26),
    name: "laptop",
    admittedBy: "s".repeat(26),
    fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
    seenAt: "2026-11-02T12:00:00.000Z",
    until: "2026-11-09T12:00:00.000Z",
    unasked: false,
  };
  expect(statusFrom("a", printed({ waiting: 0, halvedUntil: null }, [notice, { ...notice, id: 7 }])).notices).toEqual([
    notice,
  ]);
});
