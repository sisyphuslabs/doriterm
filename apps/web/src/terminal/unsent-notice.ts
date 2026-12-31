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

/** The line stalled and went on by itself: nothing could hold back what had already gone out (#5286). */
export const MAY_BE_LATE: UnsentNote = {
  label: "Typed input may have arrived late",
  detail: "The connection stalled just after you typed. Check this terminal: what you typed may have run only now.",
};

/** Done on a program's native view (../dsp) while the terminal stopped answering in the middle of a frame. */
export const ACTION_NOT_SENT: UnsentNote = {
  label: "Your last action was not sent",
  detail: "This terminal stopped answering. Check it, then do it again if you still want to.",
};
