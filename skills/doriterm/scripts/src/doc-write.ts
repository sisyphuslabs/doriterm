import { hasCode } from "./errors.ts";
import { realSchedule } from "./schedule.ts";

export const WRITE_ATTEMPTS = 60;
const LONGEST_PAUSE_MS = 60;

/**
 * Runs `write`, which reads a document and writes it at the version it read, until no other write
 * came in between. Each refusal means that another one landed, so all of many at once get their turn;
 * the uneven pause keeps them from meeting again. `first` is false once a try was refused.
 */
export const untilWritten = async <T>(write: (first: boolean) => Promise<T>): Promise<T> => {
  for (let refused = 0; ;) {
    try {
      return await write(refused === 0);
    } catch (error) {
      refused += 1;
      if (!hasCode(error, "conflict") || refused >= WRITE_ATTEMPTS) throw error;
    }
    const ms = Math.random() * Math.min(4 * refused, LONGEST_PAUSE_MS);
    await new Promise<void>((resume) => realSchedule(ms, resume));
  }
};
