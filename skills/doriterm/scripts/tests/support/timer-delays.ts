import { spyOn } from "bun:test";

/** The delays `work` set real timers to. */
export const timerDelays = async (work: () => Promise<unknown>): Promise<readonly number[]> => {
  const timers = spyOn(globalThis, "setTimeout");
  try {
    await work();
    return timers.mock.calls.map(([, ms]) => Number(ms));
  } finally {
    timers.mockRestore();
  }
};

/** The longest a timer holds; it fires at once when set to more. */
export const LONGEST = 2 ** 31 - 1;
export const THIRTY_DAYS_MS = 30 * 86_400_000;
