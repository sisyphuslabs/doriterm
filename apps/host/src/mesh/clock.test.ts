import { describe, expect, test } from "bun:test";
import { type Clock, neverEarly } from "./clock.ts";
import { ProbeBackoff } from "./probe-backoff.ts";
import { FakeClock } from "./testing/fake-clock.ts";

/** A clock whose timers fire `by` ms before their time, as Bun's do on macOS now and then; a wait shorter than that is kept. */
const earlyClock = (fake: FakeClock, by: number): Clock => ({
  now: () => fake.now(),
  after: (ms, run) => fake.after(ms > by ? ms - by : ms, run),
});

describe("a timer that fires before its time", () => {
  test.each([0.07, 15])("runs what waits on it at its time and once, however early it fires (%p ms)", async (by) => {
    const fake = new FakeClock();
    const ran: number[] = [];
    neverEarly(earlyClock(fake, by)).after(30_000, () => ran.push(fake.now()));
    await fake.advance(60_000);
    expect(ran).toEqual([30_000]);
  });

  test("is cancelled also while it waits for the rest", async () => {
    const fake = new FakeClock();
    let ran = false;
    const cancel = neverEarly(earlyClock(fake, 15)).after(30_000, () => (ran = true));
    await fake.advance(29_990);
    cancel();
    await fake.advance(60_000);
    expect(ran).toBe(false);
  });

  test("a refused add is due when its timer fires, so that it is tried again at all", async () => {
    const fake = new FakeClock();
    const clock = neverEarly(earlyClock(fake, 0.07));
    const due: boolean[] = [];
    const retries: ProbeBackoff = new ProbeBackoff(clock, () => due.push(retries.ready("b")));
    retries.later("b");
    await fake.advance(200_000);
    expect(due).toEqual([true]);
  });
});
