import { expect, test } from "bun:test";
import { uptime } from "node:os";
import { sinceBoot, sinceBootBy } from "./since-boot.ts";

/** A computer whose uptime is read in whole seconds, as Bun's is, and whose running clock stands still while it sleeps. */
function computer(startedMs: number) {
  let [up, running] = [startedMs, 0];
  return {
    clock: sinceBootBy(
      () => Math.floor(up / 1000),
      () => running,
    ),
    awake: (ms: number) => {
      up += ms;
      running += ms;
    },
    asleep: (ms: number) => {
      up += ms;
    },
  };
}

test("between two reads as much time passes as it was, wherever in a second they fall", () => {
  for (let start = 0; start < 1000; start += 90) {
    const { clock, awake } = computer(5_000_000 + start);
    let before = clock();
    for (const ms of [1, 400, 250, 9_400, 999, 60_000]) {
      awake(ms);
      expect([start, clock() - before]).toEqual([start, ms]);
      before = clock();
    }
  }
});

test("a sleep counts, to within the second or two that uptime's whole seconds leave open", () => {
  const { clock, awake, asleep } = computer(5_000_700);
  const before = clock();
  awake(3_000);
  asleep(3_600_000);
  const slept = clock() - before;
  expect(Math.abs(slept - 3_603_000)).toBeLessThanOrEqual(1_000);
  awake(500);
  expect(clock() - before - slept).toBe(500);
});

test("where the running clock goes on through a sleep, the sleep counts once", () => {
  const { clock, awake } = computer(5_000_700);
  const before = clock();
  awake(3_600_000);
  expect(clock() - before).toBe(3_600_000);
});

test("the computer's own clock says about its uptime, in fractions of a second", () => {
  expect(Math.abs(sinceBoot() - uptime() * 1000)).toBeLessThan(2_000);
  const reads = new Set(Array.from({ length: 50 }, () => sinceBoot()));
  expect(reads.size).toBeGreaterThan(1);
});
