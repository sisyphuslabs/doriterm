import type { RelayUsageDoc } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { USAGE_STEP_BYTES, UsageWrites, usageDue, usageTotal } from "./usage-due.ts";

const quarter = (bytes: number) => ({ at: "2027-01-02T00:00:00.000Z", received: bytes, sent: 0 });
const usage = (bytes: number) => ({
  since: "2027-01-01T00:00:00.000Z",
  recent: [],
  quarters: [quarter(bytes)],
  days: [],
});
const doc = (bytes: number, uplink?: RelayUsageDoc["uplink"]): RelayUsageDoc => ({
  v: 1,
  self: "host",
  usage: usage(bytes),
  ...(uplink === undefined ? {} : { uplink }),
});
const UP = { state: "connected", since: "2027-01-02T00:00:00.000Z" } as unknown as RelayUsageDoc["uplink"];

describe("when the relay usage summary is written", () => {
  test("the first time, before anything was written", () => {
    expect(usageDue(doc(0), undefined, false)).toBe(true);
  });

  test("not for bytes alone, while the total stays under a step, so idle traffic writes nothing", () => {
    expect(usageDue(doc(400), doc(0), false)).toBe(false);
    expect(usageDue(doc(USAGE_STEP_BYTES - 1), doc(0), false)).toBe(false);
  });

  test("once the total has moved a step, up or down", () => {
    expect(usageDue(doc(USAGE_STEP_BYTES), doc(0), false)).toBe(true);
    expect(usageDue(doc(0), doc(USAGE_STEP_BYTES), false)).toBe(true);
  });

  test("at once when the uplink changes state, whatever the total", () => {
    expect(usageDue(doc(0, UP), doc(0), false)).toBe(true);
    expect(usageDue(doc(0), doc(0, UP), false)).toBe(true);
    expect(usageDue(doc(0, UP), doc(0, UP), false)).toBe(false);
  });

  test("when a relay session opened since the last write, so a reader sees the count now", () => {
    expect(usageDue(doc(400), doc(0), true)).toBe(true);
  });

  test("when the host starts or stops keeping a usage count", () => {
    const none: RelayUsageDoc = { v: 1, self: "host", usage: null };
    expect(usageDue(none, doc(0), false)).toBe(true);
    expect(usageDue(doc(0), none, false)).toBe(true);
  });
});

describe("UsageWrites", () => {
  test("is due before the first write, then only on a change that is due", () => {
    const writes = new UsageWrites(() => {});
    expect(writes.due(doc(0))).toBe(true);
    writes.wrote(doc(0), true);
    expect(writes.due(doc(400))).toBe(false);
    expect(writes.due(doc(USAGE_STEP_BYTES))).toBe(true);
  });

  test("a session that opens asks for a write at once, and the write clears it", () => {
    let asked = 0;
    const writes = new UsageWrites(() => (asked += 1));
    writes.wrote(doc(0), true);
    writes.opened();
    expect(asked).toBe(1);
    expect(writes.due(doc(400))).toBe(true);
    // Found already right: the count the session's bytes reached is still not on the core, so the open stays due.
    writes.wrote(doc(400), false);
    expect(writes.due(doc(400))).toBe(true);
    writes.wrote(doc(400), true);
    expect(writes.due(doc(800))).toBe(false);
  });
});

describe("the total a write is due on", () => {
  test("adds up every quarter, both ways", () => {
    const two: RelayUsageDoc = {
      v: 1,
      self: "host",
      usage: { since: "", recent: [], quarters: [quarter(10), { ...quarter(0), sent: 5 }], days: [] },
    };
    expect(usageTotal(two)).toBe(15);
    expect(usageTotal({ v: 1, self: "host", usage: null })).toBe(0);
  });
});
