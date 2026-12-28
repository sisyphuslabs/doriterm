// Section 7 of the unified dialect (#24): a frequent wrong guess fails with the right name, and an
// options object with a key the call does not take is refused instead of dropped.
import type { Fail, Kind } from "./kinds.ts";

/** Keys a caller often types for a canonical one, with what to type instead. */
const WRONG_KEYS: Readonly<Record<string, string>> = {
  timeout: "timeoutSeconds",
  timeout_ms: "timeoutSeconds",
  envs: "env",
  workdir: "cwd",
  workingDir: "cwd",
  input: "stdin",
  oldString: "oldText",
  newString: "newText",
  find: "oldText",
  replace: "newText",
  machine: "on",
  host: "on",
};

const distance = (a: string, b: string): number => {
  const [from, to] = [a.toLowerCase(), b.toLowerCase()];
  const row = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let i = 0; i < from.length; i += 1) {
    const left = from[i];
    let diagonal = row[0] ?? 0;
    row[0] = i + 1;
    for (let j = 0; j < to.length; j += 1) {
      const right = to[j];
      const above = row[j + 1] ?? 0;
      row[j + 1] = Math.min(above + 1, (row[j] ?? 0) + 1, diagonal + (left === right ? 0 : 1));
      diagonal = above;
    }
  }
  return row[to.length] ?? 0;
};

/** The known name closest to `key`, or undefined when none is close. */
export const nearest = (key: string, known: readonly string[]): string | undefined =>
  known
    .map((name) => ({ name, far: distance(key, name) }))
    .filter(({ far }) => far <= Math.max(2, Math.floor(key.length / 3)))
    .sort((a, b) => a.far - b.far)[0]?.name;

/**
 * Throws `usage` unless `given` is undefined or a plain object whose every key is in `known`.
 * `instead` names, for a key this call refuses on purpose, what to do; its hint wins.
 */
export const checkOptions = (
  fail: Fail,
  call: string,
  given: unknown,
  known: readonly string[],
  instead: Readonly<Record<string, string>> = {},
): void => {
  if (given === undefined) return;
  if (typeof given !== "object" || given === null || Array.isArray(given)) {
    const hint =
      typeof given === "string" && known.includes("on")
        ? `pass { on: ${JSON.stringify(given)} }; ${takes(known)}`
        : takes(known);
    throw fail("usage", "bad_options", `${call}: options must be an object`, hint);
  }
  for (const key of Object.keys(given)) {
    if (known.includes(key)) continue;
    const mapped = WRONG_KEYS[key];
    const wrong = mapped !== undefined && known.includes(mapped) ? mapped : undefined;
    const better = instead[key] ?? wrong ?? nearest(key, known);
    throw fail(
      "usage",
      "unknown_option",
      `${call} has no option ${key}`,
      better === undefined ? takes(known) : `use ${better}; ${takes(known)}`,
    );
  }
};

/** Throws `usage` unless `given`, the value of `name` in `call`, is one of `choices`. */
export const checkChoice = (
  fail: Fail,
  call: string,
  name: string,
  given: unknown,
  choices: readonly string[],
): void => {
  if (choices.some((choice) => choice === given)) return;
  throw fail(
    "usage",
    "bad_choice",
    `${call}: ${name} is ${JSON.stringify(given)}`,
    `use one of ${choices.join(", ")}`,
  );
};

const takes = (known: readonly string[]): string =>
  known.length === 0 ? "it takes no options" : `it takes ${known.join(", ")}`;

export type Guesses = Readonly<Record<string, { readonly kind?: Kind; readonly hint: string }>>;

/**
 * Puts each guessed name on `target` as a non-enumerable member that throws on use with its hint
 * (`usage` unless the row names another kind). A guess that names a namespace (`box.fs`) throws
 * as soon as it is read. A name `target` already has is its own and stays.
 */
export const defineGuesses = <T extends object>(
  target: T,
  where: string,
  guesses: Guesses,
  fail: Fail,
  namespaces: readonly string[] = [],
): T => {
  for (const [name, { kind = "usage", hint }] of Object.entries(guesses)) {
    if (name in target) continue;
    const refuse = (): never => {
      throw fail(kind, kind === "usage" ? "wrong_name" : kind, `${where} has no ${name}`, hint);
    };
    Object.defineProperty(
      target,
      name,
      namespaces.includes(name)
        ? { get: refuse, configurable: true }
        : { value: refuse, configurable: true, writable: true },
    );
  }
  return target;
};
