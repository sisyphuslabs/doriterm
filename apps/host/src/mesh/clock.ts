/** Local monotonic time and timers (section 8.5: no wall clocks), injectable so tests drive time themselves. */
export interface Clock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

/**
 * `clock` with timers that never fire before their time on it: one that does is set again for the rest. Bun's timers fire
 * a little early on macOS now and then, and what runs on them asks the clock whether its time has come; told "not yet",
 * it would wait for a timer nobody sets again.
 */
export const neverEarly = (clock: Clock): Clock => ({
  now: () => clock.now(),
  after(ms, run) {
    const due = clock.now() + ms;
    const arm = (wait: number): (() => void) =>
      clock.after(wait, () => {
        const rest = due - clock.now();
        if (rest > 0) cancel = arm(rest);
        else run();
      });
    let cancel = arm(ms);
    return () => cancel();
  },
});

export const monotonicClock: Clock = neverEarly({
  now: () => performance.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

export type Random = () => number;

export const uniform = (random: Random, min: number, max: number): number => min + random() * (max - min);
