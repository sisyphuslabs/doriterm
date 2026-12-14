// The keys each dt.workspace call takes. A key a call does not take is refused before anything is
// read: a misspelled dryRun must never fall back to a write.
import { checkOptions } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";

export const AT = ["on", "machine", "dryRun"];
export const PLACED = [...AT, "before", "after", "at"];
export const PANE = [...AT, "asked"];

type Where = { readonly on?: string; readonly machine?: string };

/**
 * Refuses a key `call` does not take, then folds `on` into `machine`, its older name (#64), so the
 * planner reads one key. The two naming different machines is refused.
 */
export const checked = <T extends Where>(
  call: string,
  given: T,
  known: readonly string[],
): Omit<T, "on"> => {
  checkOptions(fail, `workspace.${call}`, given, known);
  const { on, ...rest } = given;
  if (on === undefined) return rest;
  if (rest.machine !== undefined && rest.machine !== on) {
    throw fail(
      "usage",
      "conflicting_options",
      `workspace.${call}: on is ${on} but machine is ${rest.machine}`,
      "pass on alone; machine is its older name",
    );
  }
  return { ...rest, machine: on };
};
