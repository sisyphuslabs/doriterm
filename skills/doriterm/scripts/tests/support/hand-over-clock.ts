import { readFile } from "node:fs/promises";
import type { JournalClock } from "../../src/journal.ts";

/**
 * A clock for journal sessions that contend for one lock inside one test process. Time stands
 * at `at`; a sleep ends when the lock is let go or has another owner, not after a turn of the event
 * loop. A waiter then spends its LOCK_WAIT_MS budget per hand-over of the lock, as it does on
 * the system clock, and never while the holder is still writing (#3442). It looks at the lock
 * itself: on macOS a watch can miss what happens just after it began.
 */
export const handOverClock = (path: string, at: number): JournalClock => {
  const holder = (): Promise<string> => readFile(`${path}.lock`, "utf8").catch(() => "");
  return {
    now: () => new Date(at),
    sleep: async () => {
      const seen = await holder();
      if (seen === "") return;
      for (let now = seen; now === seen; now = await holder()) await Bun.sleep(1);
    },
  };
};
