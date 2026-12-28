import type { StreamClose } from "@doriface/client";

export interface EndFacts {
  readonly reason: string | null | undefined;
  readonly exit_code: number | null | undefined;
  readonly signal: number | null | undefined;
}

/** The end facts a stream carries, plus when the core says the program ended, so the workspace can say so at once. */
export interface TerminalEndFacts extends EndFacts {
  readonly finished_ms?: number | null;
}

/** The facts of a core CLOSE, as the workspace's ended note reads them. */
export const endFacts = (close: StreamClose): TerminalEndFacts => ({
  reason: close.reason,
  exit_code: close.exit_code,
  signal: close.signal,
  finished_ms: close.finished_ms,
});

/**
 * Why a terminal view stopped showing its program, so the tab can decide its fate:
 * - `exited`: the program ended by itself, with an exit code or by a key the person typed (TYPED_SIGNALS).
 * - `finished`: the program is over, but not known to have ended by itself: somebody ended it, a signal did (a crash, an
 *   out-of-memory kill), or a reattach found it no longer live.
 * - `lost`: the core ended the stream without the program finishing, as when a kept terminal's program is lost and
 *   restarted in place; the terminal stays, and the view attaches to the program that runs in it next.
 * - `detached`: this viewer let go of it (the view unmounted); the program runs on.
 * - `dropped`: the connection went away; the client knows nothing about the program, and the view reattaches.
 * - `closed`: the person closed a view that said its program had ended; the pane goes now, whatever an earlier drop of
 *   it met (#2986).
 */
export type TerminalEnd = "exited" | "finished" | "lost" | "detached" | "dropped" | "closed";

/** What Ctrl+C and Ctrl+\ send: SIGINT and SIGQUIT. */
export const TYPED_SIGNALS: ReadonlySet<number> = new Set([2, 3]);

/** Whether the core's exit facts say the program ended by itself: an exit code, or Ctrl+C / Ctrl+\. */
export const endedByItself = ({ reason, exit_code, signal }: EndFacts): boolean =>
  reason === "exited" && (typeof exit_code === "number" || (typeof signal === "number" && TYPED_SIGNALS.has(signal)));

export function terminalEnd(close: StreamClose): TerminalEnd {
  switch (close.by) {
    case "core":
      if (close.finished_ms === null) return "lost";
      return endedByItself(close) ? "exited" : "finished";
    case "viewer":
      return "detached";
    case "connection":
      return "dropped";
  }
}

/** Only a program that ended, or the person's close of its ended view, closes its tab; a loss, a detach or a drop keeps it. */
export function closesTab(end: TerminalEnd): boolean {
  return end === "exited" || end === "finished" || end === "closed";
}
