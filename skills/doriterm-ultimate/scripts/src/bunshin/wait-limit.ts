// `wait({ until, timeoutSeconds })` of a command handle (#24, section 4).
import { checkOptions } from "../dialect/refusals.ts";
import type { CommandWaitOptions } from "./command-types.ts";
import { fail } from "./errors.ts";

/** The wait's time limit in ms, or undefined for none. */
export const waitLimitMs = (options: CommandWaitOptions): number | undefined => {
  checkOptions(fail, "wait", options, ["until", "timeoutSeconds"]);
  const { timeoutSeconds } = options;
  if (timeoutSeconds === undefined) return undefined;
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 0) {
    throw fail(
      "usage",
      "bad_options",
      `timeoutSeconds must be 0 or more (got ${timeoutSeconds})`,
      "pass a number of seconds, or leave it out to wait without a limit",
    );
  }
  return timeoutSeconds * 1000;
};
