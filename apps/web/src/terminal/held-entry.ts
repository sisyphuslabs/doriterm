import type { InputKind } from "../connection/session-input.ts";
import type { Moment } from "../connection/moment.ts";
import type { TerminalInput } from "./terminal-view-props.ts";

/** One input waiting to be written, with whether the person typed it: the mark lives and goes with the input. */
export interface HeldEntry {
  readonly data: TerminalInput;
  readonly person: boolean;
  readonly kind: InputKind;
  /** The keystroke, or when it was pasted or answered. */
  readonly at: Moment;
  /** It could not be written when it was given. */
  readonly waited?: true;
}

/** Letters from the keyboard that waited. No control and no escape sequence, so any cut of them reads the same. */
const isLetters = ({ data, kind, waited }: HeldEntry): boolean =>
  kind === "key" && waited === true && typeof data === "string" && !/\p{Cc}/u.test(data);

/**
 * What goes out in one write from the front of `pending`: its first entry, with the letters typed right behind it when it
 * is letters too. In Git Bash on Windows, letters written one by one in a burst can change places (#5837). They count as
 * typed when the first of them was. Enter stays a write of its own, or a program could take the line for a paste.
 */
export function typedRun(
  first: HeldEntry,
  pending: readonly HeldEntry[],
): { readonly entry: HeldEntry; readonly count: number } {
  if (!isLetters(first)) return { entry: first, count: 1 };
  const end = pending.findIndex((each) => !isLetters(each));
  const count = end === -1 ? pending.length : end;
  return {
    entry: {
      ...first,
      data: pending
        .slice(0, count)
        .map(({ data }) => String(data))
        .join(""),
    },
    count,
  };
}
