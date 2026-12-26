import { MAX_TIMER_MS } from "./lines.ts";

/** Runs `fire` after `ms` unless the returned cancel is called first. */
export type Schedule = (ms: number, fire: () => void) => () => void;

export const realSchedule: Schedule = (ms, fire) => {
  const timer = setTimeout(fire, Math.min(ms, MAX_TIMER_MS));
  return () => clearTimeout(timer);
};

/** Resolves after `ms`, or rejects with the signal's reason as soon as it aborts. */
export const pauseFor = async (
  schedule: Schedule,
  ms: number,
  signal?: AbortSignal,
): Promise<void> => {
  signal?.throwIfAborted();
  const waiting = Promise.withResolvers<void>();
  const abort = (): void => waiting.reject(signal?.reason);
  const cancel = schedule(ms, () => waiting.resolve());
  signal?.addEventListener("abort", abort, { once: true });
  try {
    signal?.throwIfAborted();
    await waiting.promise;
  } finally {
    signal?.removeEventListener("abort", abort);
    cancel();
  }
};
