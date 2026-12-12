// How a session waiting for the journal lock spaces its looks at it.
export const LOCK_RETRY_MS = 25;
// A waiter doubles its pause up to this: a short hold is met at once, and waiting out a whole
// backstop behind one holder costs tens of looks at the lock, not thousands.
export const LOCK_RETRY_MAX_MS = 1_000;

/**
 * The pauses of one wait, `limit` ms in all. The pause grows while the same holder keeps the
 * lock and starts over when the lock changes hands, so a session that has waited long looks as
 * often as one that just arrived.
 */
export const lockWait = (limit: number) => {
  let waited = 0;
  let pause = LOCK_RETRY_MS;
  let holder: string | undefined;
  return {
    /** Counted in pauses, not on the clock, so a clock that steps back cannot stretch the wait. */
    over: (): boolean => waited >= limit,
    /** The next pause, behind the holder just seen; the last one is cut to what is left. */
    pauseBehind: (seen: string): number => {
      if (seen !== holder) pause = LOCK_RETRY_MS;
      holder = seen;
      const next = Math.min(pause, limit - waited);
      waited += next;
      pause = Math.min(pause * 2, LOCK_RETRY_MAX_MS);
      return next;
    },
  };
};
