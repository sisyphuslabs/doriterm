import { messageOf } from "@doriface/protocol";
import { PERSON_ONLY, PERSON_RULE } from "../person-only.ts";
import type { CliResult } from "./hc-cli.ts";

/** How long a program gets to draw what a key did before the terminal is looked at for the next one. */
const DRAW_MS = 100;
export const drawPause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, DRAW_MS));

/**
 * A `keys` command as one command for each key, so that the terminal is looked at before every one. One with an option hc
 * does not have for it stays whole: hc refuses it.
 */
export function keyByKey(argv: readonly string[]): readonly (readonly string[])[] {
  const [verb = "", ...words] = argv;
  if (verb !== "keys") return [argv];
  const end = words.includes("--") ? words.indexOf("--") : words.length;
  const isOption = (word: string, at: number): boolean => at < end && word.startsWith("-") && word !== "-";
  const options = words.filter(isOption);
  const [terminal = "", ...keys] = words.filter((word, at) => at !== end && !isOption(word, at));
  if (keys.length < 2 || options.some((option) => option !== "--json")) return [argv];
  const before = [verb, ...options, "--", terminal];
  return keys.map((key) => before.concat(key));
}

export interface LookedRun {
  /** Whether a person is asked in the terminal now. */
  readonly isAsked: () => Promise<boolean>;
  readonly run: (argv: readonly string[]) => Promise<CliResult>;
  readonly pause: () => Promise<void>;
}

/** Runs the commands in order, each after a look; what stops them says how many keys went in before. */
export async function runLooked(
  commands: readonly (readonly string[])[],
  { isAsked, run, pause }: LookedRun,
): Promise<{ readonly refused: { readonly kind: string; readonly message: string } } | { readonly ran: CliResult }> {
  let ran: CliResult | undefined;
  for (const [done, argv] of commands.entries()) {
    const before = done === 0 ? "" : `${done} of ${commands.length} keys went in; the rest was not pressed. `;
    // oxlint-disable-next-line no-await-in-loop -- each key goes in after the one before it was drawn
    if (done > 0) await pause();
    let asked: boolean;
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      asked = await isAsked();
    } catch (error) {
      if (done === 0) throw error;
      throw new Error(`${before}${messageOf(error)}`, { cause: error });
    }
    if (asked)
      return {
        refused: done === 0 ? PERSON_ONLY : { kind: PERSON_ONLY.kind, message: `${before}${PERSON_RULE}` },
      };
    // oxlint-disable-next-line no-await-in-loop -- as above
    ran = await run(argv);
    if (ran.exitCode !== 0) return { ran: { ...ran, stderr: `${before}${ran.stderr}` } };
  }
  if (ran === undefined) throw new Error("no command to run");
  return { ran };
}
