import { terminalNotes } from "./terminal-notes.ts";

/**
 * What was typed for a terminal and never reached its program, in plain words, until the person dismisses it: the one
 * connection outcome the person must act on (type it again), said small, for that terminal, outside it (#2033). A
 * program that ended has no terminal to say it beside, so that case stays a toast (use-terminal-attach.ts).
 */
export const unsentInput = terminalNotes<UnsentNote>();

export interface UnsentNote {
  readonly label: string;
  readonly detail: string;
}

/** `why`: "Typed input was not sent", with its reason. */
export const notSentNote = (why: string): UnsentNote => ({
  label: "Typed input was not sent",
  detail: `${why}. Type it again.`,
});

/** Some of it may have run: typing it again without looking could run it twice. */
export const MAY_BE_LOST: UnsentNote = {
  label: "Typed input may not have arrived",
  detail: "The connection was lost just after you typed. Check this terminal before you type it again.",
};
