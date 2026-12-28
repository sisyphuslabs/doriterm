import { useSyncExternalStore } from "react";
import type { Moment } from "../connection/moment.ts";
import { terminalNotes } from "./terminal-notes.ts";

/** Something the person typed was not sent, or may not have arrived: until they say "Type on" nothing more is sent. */
export interface Hold {
  readonly why: "not sent" | "too much" | "left" | "restarted" | "behind signal" | "unknown";
  /** What the first thing was that was not sent. */
  readonly what: "typing" | "paste";
  /** The connection was away for more than 10 s; not known to be so while `since` says when it went. */
  readonly longer: boolean;
  /** When the connection went, until it is back or `longer` is known. */
  readonly since: Moment | null;
  /** Turns over with every key that is not sent, so the notice shows that it was seen. Never how many. */
  readonly beat: boolean;
  /** What became of the Ctrl+C the person asked for: it waits to be sent, or was not sent. Null: none, or it went out. */
  readonly interrupt: "waiting" | "not sent" | null;
}

/** What the person's typing into one terminal stands at. Never the text. */
export interface TypingState {
  readonly hold: Hold | null;
  /** The start of a line went out and its end did not. */
  readonly lineBegun: boolean;
  /** A Ctrl+C may have come in one instant with a half line and not have cleared it (#5328). */
  readonly clearInDoubt: boolean;
  /** A paste was cut in paste mode, and its end mark is still owed to the program. */
  readonly pasteOpen: boolean;
}

/** By terminal, not by view: a terminal that is left and opened again is still held. One that ends takes it along. */
export const typingStates = terminalNotes<TypingState>();

const FRESH: TypingState = { hold: null, lineBegun: false, clearInDoubt: false, pasteOpen: false };

/** Why a terminal's input is held; null while it is not. A view renders when that changes, not with every line begun. */
export const useHold = (address: string): Hold | null =>
  useSyncExternalStore(typingStates.subscribe, () => typingStates.of(address)?.hold ?? null);

/** Where a terminal's typing stands, and how it is set. */
export interface TypingStore {
  readonly get: () => TypingState;
  readonly set: (state: Partial<TypingState>) => void;
}

export const typingOf = (address: () => string): TypingStore => ({
  get: () => typingStates.of(address()) ?? FRESH,
  set: (change) => {
    const now = typingStates.of(address()) ?? FRESH;
    const next = { ...now, ...change };
    if (Object.keys(FRESH).some((key) => now[key as keyof TypingState] !== next[key as keyof TypingState]))
      typingStates.note(address(), next);
  },
});

/** The same for input that belongs to no terminal of the page. */
export function ownTyping(): TypingStore {
  let state = FRESH;
  return { get: () => state, set: (change) => void (state = { ...state, ...change }) };
}
