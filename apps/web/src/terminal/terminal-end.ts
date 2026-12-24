import type { StreamClose } from "@doriface/client";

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
const TYPED_SIGNALS: ReadonlySet<number | null> = new Set([2, 3]);
const endedByItself = ({ reason, exit_code, signal }: StreamClose): boolean =>
  reason === "exited" && (exit_code !== null || TYPED_SIGNALS.has(signal));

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
