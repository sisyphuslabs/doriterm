import { expect, test } from "bun:test";
import { RelayCloseError } from "@doriface/relay-client";
import { dialFailure } from "./dial-outcome.ts";
import { DialPolicy, type DueReason } from "./dial-policy.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";

function policy() {
  const clock = new FakeClock();
  const due: { reason: DueReason; at: number }[] = [];
  const dials = new DialPolicy({
    clock,
    random: seededRandom(7),
    onDue: (_, reason) => due.push({ reason, at: clock.now() }),
  });
  return { clock, dials, due };
}

test("a dial refused because the member's host is full maps to `full`; the relay's own 4429 stays a rate limit", () => {
  expect(dialFailure(new RelayCloseError(4429, "closed by host"))).toBe("full");
  expect(dialFailure(new RelayCloseError(4429, "rate limited"))).toBe(4429);
  expect(dialFailure(new RelayCloseError(4404, "host offline"))).toBe(4404);
});

test("a full host halves no budget and is probed after 5 s, doubling to 20 s, until a dial connects (#3488)", async () => {
  const { clock, dials, due } = policy();
  for (let i = 0; i < 4; i++) {
    dials.report("m", "full");
    // oxlint-disable-next-line no-await-in-loop -- each probe is due only after the one before
    await clock.advance(20_000);
  }
  expect(dials.budget).toBe(12);
  expect(dials.halvedUntil()).toBeUndefined();
  expect(due.filter((entry) => entry.reason === "probe").map((entry) => entry.at)).toEqual([
    5_000, 30_000, 60_000, 80_000,
  ]);
  dials.report("m", "connected");
  expect(dials.gate("m")).toBeUndefined();
});
