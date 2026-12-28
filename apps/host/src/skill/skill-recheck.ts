import { realTimer, type StartTimer } from "../telemetry/daily-active.ts";
import { failuresOf } from "./agent-skill.ts";
import type { SkillRefresh } from "./skill-update.ts";

/** How long a waiting update stays idle before checking again whether an omo session is still open. */
export const SKILL_RECHECK_MS = 60_000;

export interface SkillRefreshDriver {
  /** Runs the automatic refresh now, arming the recheck when an update waits. */
  refresh(): Promise<void>;
  /** The person's own install ran: clear the wait and stop the recheck. */
  clear(): void;
  /** Stops the recheck and settles once a refresh in flight is done. */
  stop(): Promise<void>;
}

const hasWaiting = (refreshes: readonly SkillRefresh[]): boolean =>
  refreshes.some(({ results }) => results.some((result) => result.action === "waiting"));

/**
 * Runs the automatic skill refresh and, while it waits for an omo session to end, checks again on a timer. A waiting
 * copy is reported as a state change; a tick that still waits logs nothing and writes no host info. When no copy waits
 * any more, the timer is cancelled; the host stops the driver through `stop`.
 */
export function skillRefreshDriver(
  run: () => Promise<readonly SkillRefresh[]>,
  refreshInfo: () => void,
  log: (line: string) => void,
  timer: StartTimer = realTimer,
): SkillRefreshDriver {
  let waiting = false;
  let stopped = false;
  let cancel: (() => void) | undefined;
  let inFlight: Promise<void> | undefined;

  const disarm = (): void => {
    cancel?.();
    cancel = undefined;
  };

  const arm = (): void => {
    if (stopped) return;
    disarm();
    cancel = timer(() => (stopped ? undefined : track()), SKILL_RECHECK_MS);
  };

  const report = (refreshes: readonly SkillRefresh[]): boolean => {
    const stillWaiting = hasWaiting(refreshes);
    const transition = stillWaiting !== waiting;
    const quiet = waiting && !transition;
    let changed = transition;
    for (const { skill: name, results } of refreshes) {
      if (!quiet) for (const failure of failuresOf(results)) log(`agent skill: cannot update ${name} in ${failure}`);
      for (const { dir, action } of results) {
        if (action === "waiting") {
          if (!waiting) log(`agent skill: ${name} in ${dir} waits until no omo session is open`);
        } else if (action === "updated") {
          log(`agent skill: updated ${name} in ${dir}`);
          changed = true;
        } else if (action === "edited" && !quiet) {
          log(`agent skill: left ${name} in ${dir} as it is: it was changed by hand`);
          changed = true;
        } else if (action === "foreign" && !quiet) {
          log(`agent skill: left ${name} in ${dir} as it is: Doriterm did not install it`);
          changed = true;
        }
      }
    }
    waiting = stillWaiting;
    return changed;
  };

  const refresh = async (): Promise<void> => {
    let refreshes: readonly SkillRefresh[];
    try {
      refreshes = await run();
    } catch (error) {
      if (stopped) return;
      log(`agent skill: cannot update the copies an older host wrote: ${String(error)}`);
      if (waiting) arm();
      return;
    }
    if (stopped) return;
    const changed = report(refreshes);
    if (waiting) arm();
    else disarm();
    if (changed) refreshInfo();
  };

  const track = (): Promise<void> => {
    const flight = refresh().finally(() => {
      if (inFlight === flight) inFlight = undefined;
    });
    inFlight = flight;
    return flight;
  };

  return {
    refresh: track,
    clear: () => {
      waiting = false;
      disarm();
    },
    stop: async () => {
      stopped = true;
      disarm();
      await inFlight;
    },
  };
}
