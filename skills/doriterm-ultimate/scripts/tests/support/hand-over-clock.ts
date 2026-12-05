import { watch } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { JournalClock } from "../../src/journal.ts";

/**
 * A clock for journal sessions that contend for one lock inside one test process. Time stands
 * at `at`; a sleep ends when the lock file is taken or let go, not after a turn of the event
 * loop. A waiter then spends its LOCK_WAIT_MS budget per hand-over of the lock, as it does on
 * the system clock, and never while the holder is still writing (#3442).
 */
export const handOverClock = (path: string, at: number): JournalClock => {
  const lock = `${path}.lock`;
  return {
    now: () => new Date(at),
    sleep: () =>
      new Promise((resolve) => {
        let woken = false;
        const wake = (): void => {
          if (woken) return;
          woken = true;
          watcher.close();
          resolve(undefined);
        };
        // Watch first, then look: a hand-over between the two still wakes the sleeper.
        const watcher = watch(dirname(lock), (_event, name) => {
          if (name === null || name === basename(lock)) wake();
        });
        stat(lock).then(
          () => undefined,
          () => wake(),
        );
      }),
  };
};
