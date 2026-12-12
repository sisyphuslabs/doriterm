import { terminalNotes } from "./terminal-notes.ts";

/**
 * What was typed for a terminal and never reached its program, in plain words, until the person dismisses it: the one
 * connection outcome the person must act on (type it again), said small, for that terminal, outside it (#2033). A
 * program that ended has no terminal to say it beside, so that case stays a toast (use-terminal-attach.ts).
 */
export const unsentInput = terminalNotes<string>();
