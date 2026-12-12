import type { StartTimer } from "./daily-active.ts";

interface Armed {
  readonly run: () => void;
  readonly at: number;
}

/** A clock and timers a test moves by hand: a UTC day passes, or a machine sleeps, without waiting for it. */
export function virtualTime(start: number) {
  let now = start;
  const armed = new Set<Armed>();
  const timer: StartTimer = (run, ms) => {
    const entry = { run, at: now + ms };
    armed.add(entry);
    return () => void armed.delete(entry);
  };
  const next = (): Armed | undefined =>
    [...armed].reduce<Armed | undefined>(
      (first, entry) => (first === undefined || entry.at < first.at ? entry : first),
      undefined,
    );
  /** Runs the earliest armed timer, moving the clock to its deadline (a timer that fires late leaves the clock where it is). */
  const fire = (): void => {
    const due = next();
    if (due === undefined) throw new Error("no timer is armed");
    armed.delete(due);
    now = Math.max(now, due.at);
    due.run();
  };
  /** Moves the clock to `at`, running every timer due by then in the order they are due. */
  const advanceTo = (at: number): void => {
    for (let due = next(); due !== undefined && due.at <= at; due = next()) fire();
    now = at;
  };
  /** Moves the clock without running any timer, as a machine that slept: what was due fires late. */
  const sleep = (ms: number): void => {
    now += ms;
  };
  return { now: () => now, timer, fire, advanceTo, sleep, armedAt: () => next()?.at };
}
