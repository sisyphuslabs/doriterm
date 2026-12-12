import { MAX_TIMER_MS } from "../src/lines.ts";

export type Clock = {
  readonly now: () => number;
  readonly after: (ms: number, fire: () => void) => () => void;
};

export const realClock: Clock = {
  now: Date.now,
  after: (ms, fire) => {
    const timer = setTimeout(fire, Math.min(Math.max(ms, 0), MAX_TIMER_MS));
    return () => clearTimeout(timer);
  },
};

export const pause = (clock: Clock, ms: number) => {
  let cancel = (): void => {};
  const done = new Promise<void>((resolve) => {
    if (ms <= 0) resolve();
    else cancel = clock.after(ms, resolve);
  });
  return { done, cancel: () => cancel() };
};
