import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import type { MirroredScreen } from "../terminal/mirrored-screens.ts";
import type { ConnectionState } from "../connection/store.ts";

/**
 * Where a terminal's prompt card stands: up, its screen still being read for one (#192 reads Claude Code's and Codex's
 * dialogs), none coming, or none because the agent drew only part of its dialog on a screen too small for it.
 */
export type CardState = "shown" | "reading" | "none" | "part";

/**
 * A live agent blocked on a person with no card up (#1527, #1555): a plain "continue?", a menu, a confirm, an agent this
 * client cannot read, or a Claude Code or Codex screen its reader found no dialog on. It is answered in the terminal; the
 * card offers the keys that accept nothing, one tap each. While a card may still come from the screen being read, nothing shows, so the strip never flashes
 * ahead of the card.
 */
export function waitsOnKeys(terminal: Terminal, card: CardState): boolean {
  return terminal.state === "live" && terminal.status?.state === "blocked" && (card === "none" || card === "part");
}

/**
 * Whether `connection` is one of this app's links and takes a key now: open, and not being carried over a new socket.
 * A link that is connecting, failed, or resuming after a drop still shows the terminal's last status, which may be
 * stale, and a key pressed meanwhile reaches nothing.
 */
export function linkUp(entries: readonly { readonly state: ConnectionState }[], connection: HcConnection): boolean {
  return entries.some(
    ({ state }) => state.phase === "open" && state.connection === connection && state.resuming !== true,
  );
}

/** What the pane's polite live region says as the strip appears. */
export const WAITING_ANNOUNCEMENT =
  "The agent is waiting for input. Read its question in the terminal and answer it there.";

/**
 * The keys offered: back out, and move a menu's cursor. None that accepts: this card does not know what is asked, so the
 * person answers in the terminal, where the question stands.
 */
export const WAITING_KEYS = [
  { key: "esc", label: "Esc", name: "Escape" },
  { key: "up", label: "↑", name: "Arrow up" },
  { key: "down", label: "↓", name: "Arrow down" },
] as const;

/** How far above the cursor a prompt's words may sit (a `read` that put the cursor on the line under its question). */
const PROMPT_REACH = 2;
/** Longer than this, a line is output, not a prompt. */
const PROMPT_MAX = 160;
/** A bare input sigil (`>`, `❯`, `›`, `$`, `%`, `#`, `»`) carries no question text on its own. */
const BARE_PROMPT_SIGIL = /^[❯›>$%#»]$/;
/** A horizontal box rule (`────`, `━━━━`, `╌╌╌╌`) bounds a composer/box rather than holding prompt text. */
const BOX_RULE = /^[─━╌]{10,}$/;

/**
 * The line a waiting agent asks on (#3269): the cursor's row, or the nearest non-blank one just above it, trimmed.
 * Bare prompt sigils are skipped so the card never displays a lone `>` as a question, and a horizontal rule stops the
 * upward scan so output above a framed composer is not mistaken for a prompt. None when the screen has no cursor,
 * nothing meaningful sits within reach, or the line is too long to be a question.
 */
export function promptLine(screen: string, cursorRow: number | undefined): string | undefined {
  if (cursorRow === undefined) return undefined;
  const rows = screen.split("\n");
  for (let row = cursorRow; row >= Math.max(0, cursorRow - PROMPT_REACH); row -= 1) {
    const line = rows[row]?.trim() ?? "";
    if (BOX_RULE.test(line)) break;
    if (line === "" || BARE_PROMPT_SIGIL.test(line)) continue;
    return line.length > PROMPT_MAX ? undefined : line;
  }
  return undefined;
}

const schedulePrompt = (run: () => void): (() => void) => {
  const timer = setTimeout(run, 200);
  return () => clearTimeout(timer);
};

/** One store per mounted strip. Read immediately, then sample the latest cursor neighborhood once per write burst. */
export function promptStore(screen: MirroredScreen | undefined, schedule = schedulePrompt) {
  const read = (): string | undefined => {
    const cursor = screen?.cursorRow();
    if (screen === undefined || cursor === undefined) return undefined;
    const first = Math.max(0, cursor - PROMPT_REACH);
    return promptLine(screen.text(first, cursor + 1), cursor - first);
  };
  let line = read();
  return {
    snapshot: () => line,
    subscribe(changed: () => void) {
      if (screen === undefined) return () => {};
      let cancel: (() => void) | undefined;
      const refresh = () => {
        cancel = undefined;
        const next = read();
        if (next === line) return;
        line = next;
        changed();
      };
      const stop = screen.onWritten(() => {
        cancel ??= schedule(refresh);
      });
      // Include writes between render and subscribing, including a Strict Mode remount.
      refresh();
      return () => {
        stop();
        cancel?.();
      };
    },
  };
}

/**
 * Reports whether the latest press failed (#1555): each press clears the failure, and a press that settles after a later
 * one was made says nothing, so a failure never stays up over a press that went through.
 */
export function latestPress(onFailed: (failed: boolean) => void): (send: () => Promise<unknown>) => void {
  let latest = 0;
  return (send) => {
    const press = ++latest;
    onFailed(false);
    send().then(
      () => undefined,
      () => {
        if (press === latest) onFailed(true);
      },
    );
  };
}
