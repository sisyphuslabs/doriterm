import { uptime } from "node:os";

/** Bun gives the uptime in whole seconds, so without any sleep it can be ahead of the running clock by this much. */
const STEP_MS = 1_000;

/**
 * A clock in ms that goes on while the computer sleeps, as `uptimeSeconds` does, in the even steps of `running`, which
 * stands still meanwhile. Input is judged by the difference of two reads, so it must not depend on where in a second they
 * fall.
 */
export function sinceBootBy(uptimeSeconds: () => number, running: () => number): () => number {
  let ahead = uptimeSeconds() * 1000 - running();
  return () => {
    const slept = uptimeSeconds() * 1000 - (running() + ahead);
    if (slept > STEP_MS) ahead += slept;
    return running() + ahead;
  };
}

/**
 * The time input is judged by, in ms since this computer started: over a restart of the host to within a second, and
 * through every change of the wall clock. One for all links.
 */
export const sinceBoot = sinceBootBy(uptime, () => performance.now());
