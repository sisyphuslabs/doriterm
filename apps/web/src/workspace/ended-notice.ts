import { machineOf } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { useSyncExternalStore } from "react";
import { rosterFor } from "../roster/rosters.ts";
import { endedByItself, TYPED_SIGNALS, type TerminalEndFacts } from "../terminal/terminal-end.ts";
import { terminalTitle } from "./display-name.ts";

/**
 * Why a terminal that was ended from outside is gone, in the core's own words, mapped to plain words. `unknown` is a
 * reason the core gave that this page does not know, or none at all: the line then says only "ended", never a guess.
 */
export type EndedWhy =
  | { readonly kind: "signal"; readonly signal: number }
  | { readonly kind: "holder-lost" }
  | { readonly kind: "stopped-by-restart" }
  | { readonly kind: "server-stop" }
  | { readonly kind: "host-shutdown" }
  | { readonly kind: "signaled" }
  | { readonly kind: "unknown" };

/** One terminal that ended from outside, kept in the workspace line until the person dismisses it. */
export interface EndedNote {
  /** One ending of one session: its address, program pid and start, so a repeated report of it is the same note. */
  readonly key: string;
  readonly address: string;
  readonly name: string;
  /** An added machine's name, when the terminal was not on this computer. */
  readonly machine: string | undefined;
  readonly endedMs: number;
  readonly why: EndedWhy;
}

/** The fields of hc's terminal record that say whether and why a program ended, as `terminal.get` and the feed give them. */
export interface EndRecord {
  readonly state?: string;
  readonly reason?: string | null;
  readonly exit_code?: number | null;
  readonly signal?: number | null;
}

/**
 * What ended this terminal, or null when nothing should be said. A program that ended by itself (an exit code, or
 * Ctrl+C / Ctrl+\), and a terminal a person closed (`killed`) stay silent. An older core with no reason on a finished
 * record says nothing either unless the page saw the program end from outside (`knownAbnormal`, from the stream close)
 * or the record still carries a signal: then the line says "ended" and never invents a cause.
 */
export function endedWhy(record: EndRecord, knownAbnormal = false): EndedWhy | null {
  if (record.state !== "finished") return null;
  const reason = record.reason ?? null;
  const signal = record.signal ?? null;
  if (reason === "killed") return null;
  if (endedByItself({ reason, exit_code: record.exit_code ?? null, signal })) return null;
  switch (reason) {
    case "exited":
      return signal !== null ? { kind: "signal", signal } : { kind: "unknown" };
    case "holder_lost":
      return { kind: "holder-lost" };
    case "stopped_by_restart":
      return { kind: "stopped-by-restart" };
    case "server_stop":
      return { kind: "server-stop" };
    case "host_shutdown":
      return { kind: "host-shutdown" };
    case "signaled":
      if (signal !== null && TYPED_SIGNALS.has(signal)) return null;
      return signal !== null ? { kind: "signal", signal } : { kind: "signaled" };
    case null:
      break;
    default:
      return { kind: "unknown" };
  }
  if (typeof record.exit_code === "number") return null;
  if (signal !== null) return TYPED_SIGNALS.has(signal) ? null : { kind: "signal", signal };
  return knownAbnormal ? { kind: "unknown" } : null;
}

/** The reason in plain words, after the name and the time; null when the core gave none, so the line says only "ended". */
export function endedWhyText(why: EndedWhy): string | null {
  switch (why.kind) {
    case "signal":
      return `killed by signal ${why.signal}`;
    case "holder-lost":
      return "the terminal was lost";
    case "stopped-by-restart":
      return "it was no longer running after a restart";
    case "server-stop":
      return "Doriterm's terminals were stopped on the computer it ran on";
    case "host-shutdown":
      return "the computer was shutting down, restarting or signing out";
    case "signaled":
      return "killed by a signal";
    case "unknown":
      return null;
  }
}

/** "just now", "2m ago", "3h ago", "2 days ago": when it ended, as the workspace reads it. */
export function endedAgo(endedMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - endedMs) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

/** The terminal's name on every surface, with its machine for an added one, so two terminals of one name are told apart. */
export const endedWho = (note: EndedNote): string =>
  note.machine === undefined ? note.name : `${note.name} on ${note.machine}`;

/** One ending in words: which terminal, when, and why; an unknown reason ends at "ended". */
export function endedText(note: EndedNote, nowMs: number): string {
  const why = endedWhyText(note.why);
  return `${endedWho(note)} ended ${endedAgo(note.endedMs, nowMs)}${why === null ? "" : `: ${why}`}`;
}

/** The line for the workspace: the newest ending, and how many earlier ones wait behind it, in one line. */
export function endedLineLabel(notes: readonly EndedNote[], nowMs: number): string {
  const latest = notes.at(-1);
  if (latest === undefined) return "";
  const earlier = notes.length - 1;
  return `${endedText(latest, nowMs)}${earlier === 0 ? "" : ` (+${earlier} earlier)`}`;
}

/** Every ending waiting behind the line, newest first, for the tooltip or the phone's sheet. */
export function endedLineDetail(notes: readonly EndedNote[], nowMs: number): string {
  return notes
    .toReversed()
    .map((note) => `${endedText(note, nowMs)}.`)
    .join(" ");
}

/** The note for a finished terminal record, or null when the end is one the line stays silent about. */
export function endedNoteOf(
  terminal: Terminal,
  options: { readonly knownAbnormal?: boolean; readonly now?: number } = {},
): EndedNote | null {
  const why = endedWhy(terminal, options.knownAbnormal === true);
  if (why === null) return null;
  const endedMs = typeof terminal.finished_ms === "number" ? terminal.finished_ms : (options.now ?? Date.now());
  const key = `${terminal.address}:${terminal.pid ?? ""}:${terminal.created_ms}`;
  return {
    key,
    address: terminal.address,
    name: terminalTitle(terminal),
    machine: machineOf(terminal.address),
    endedMs,
    why,
  };
}

/**
 * The workspace's endings from outside, kept apart from the terminal notes that go with their terminal (#2292): a
 * terminal that ended is gone from the feed, and its line stays until the person dismisses it. Newest last. A repeated
 * report of the same ending adds nothing.
 */
class EndedNotices {
  #notes: readonly EndedNote[] = [];
  #core: string | null = null;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly snapshot = (): readonly EndedNote[] => this.#notes;

  /** First core this workspace shows, or another core after a change of connection: an old core's endings are not news. */
  bind(core: string): void {
    if (this.#core === core) return;
    this.#core = core;
    if (this.#notes.length === 0) return;
    this.#notes = [];
    this.#changed();
  }

  add(note: EndedNote): boolean {
    if (this.#notes.some((each) => each.key === note.key)) return false;
    this.#notes = [...this.#notes, note];
    this.#changed();
    return true;
  }

  /** Whether the line already says why the terminal at `address` ended, so a short toast about it would say it twice. */
  saysEnded(address: string): boolean {
    return this.#notes.some((note) => note.address === address);
  }

  readonly dismiss = (): void => {
    if (this.#notes.length === 0) return;
    this.#notes = [];
    this.#changed();
  };

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

export const endedNotices = new EndedNotices();

/** The workspace's endings from outside, as a component reads them. */
export const useEndedNotices = (): readonly EndedNote[] =>
  useSyncExternalStore(endedNotices.subscribe, endedNotices.snapshot);

/** Records the ending in `terminal` when it is one the line says, returning its note; null when it stays silent. */
export function recordEnded(
  terminal: Terminal,
  options: { readonly knownAbnormal?: boolean; readonly now?: number } = {},
): EndedNote | null {
  const note = endedNoteOf(terminal, options);
  if (note !== null) endedNotices.add(note);
  return note;
}

/**
 * Records an end the stream reported as `finished`: the feed usually holds the core's record by now, and a
 * `terminal.get` answers when it does not. A terminal the core no longer has was removed by an End, so nothing is said.
 */
export function recordFinished(connection: HcConnection, address: string, facts?: TerminalEndFacts): void {
  const seen = rosterFor(connection).live.get(address);
  if (seen !== undefined) {
    const record = facts === undefined ? seen : withEndFacts(seen, facts);
    if (record.state === "finished") {
      recordEnded(record, { knownAbnormal: true });
      return;
    }
  }
  void connection.call("terminal.get", { terminal: address }).then(
    (terminal) => {
      recordEnded(terminal, { knownAbnormal: true });
      return terminal;
    },
    () => undefined,
  );
}

/** The roster's terminal with the stream's end facts over it, so the line can be written before the feed catches up. */
function withEndFacts(terminal: Terminal, facts: TerminalEndFacts): Terminal {
  return {
    ...terminal,
    state: "finished",
    reason: facts.reason ?? null,
    exit_code: facts.exit_code ?? null,
    signal: facts.signal ?? null,
    finished_ms: facts.finished_ms ?? terminal.finished_ms ?? null,
  };
}
