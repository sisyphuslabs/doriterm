/** Runs another process in tiny steps, so that it can be stopped at a moment too short to catch while it runs (#5076). */
const STEP_MS = 0.2;

const spin = (ms: number): void => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};
const signal = (pids: readonly number[], name: NodeJS.Signals): number =>
  pids.filter((pid) => {
    try {
      return process.kill(pid, name);
    } catch {
      return false;
    }
  }).length;

/**
 * Pauses the processes that `find` names, looks, and lets them run a moment, until `moment` holds. They stay paused then,
 * and their numbers are the answer; undefined when they ended or `ms` passed first.
 */
export function pauseAt(
  find: () => readonly number[],
  moment: () => boolean,
  ms: number,
): readonly number[] | undefined {
  const deadline = performance.now() + ms;
  let pids = find();
  let nobodySince: number | undefined;
  while (performance.now() < deadline) {
    if (signal(pids, "SIGSTOP") === 0) {
      nobodySince ??= performance.now();
      if (performance.now() - nobodySince > 5_000) return undefined;
      pids = find();
      continue;
    }
    nobodySince = undefined;
    if (moment()) {
      // The pause reaches the other processor a little later than this one goes on.
      spin(2);
      if (moment()) return pids;
    }
    signal(pids, "SIGCONT");
    spin(STEP_MS);
  }
  signal(pids, "SIGCONT");
  return undefined;
}
export const endPaused = (pids: readonly number[]): number => signal(pids, "SIGKILL");
export const goOn = (pids: readonly number[]): number => signal(pids, "SIGCONT");
