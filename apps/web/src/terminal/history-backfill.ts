import type { HcConnection } from "@doriface/client";
import type { WTerm } from "@wterm/react";

/**
 * A reattach to a view the core painted asks for the screen alone (#1997), so the rows that scrolled off the core's
 * screen while the line was down (the view's own last screen among them) would never reach the view (#2033). hc's
 * attach has no position to resume from (herdrdev/herdr-core#233), so the view finds the place itself: it reads the
 * core's history as text (`terminal.read`), finds where its own history ends in it, and writes what follows into its
 * history before the core repaints the screen. Only when the core's history no longer reaches back that far is
 * anything missing, and only then is it said (history-gap-notice.ts).
 */

/** How many of the view's newest history lines must be found in the core's, in order. */
const ANCHOR_LINES = 40;
/** How far back past the anchor a match is compared, to tell the real place from a later repeat of the same lines. */
const CONTEXT_LINES = 400;
/** The history rows asked of the core: a small read first, a larger one when the view's place lies further back. */
export const READ_STEPS = [500, 5_000] as const;

/** What a reattach found: nothing to add, the rows it adds, or rows added with the older part still missing. */
export type Backfill =
  | { readonly kind: "none" }
  | { readonly kind: "recovered"; readonly lines: readonly string[] }
  | { readonly kind: "gap"; readonly lines: readonly string[] };

/** The core's history above its screen, as joined lines; `whole`: hc holds no history older than these (it dropped it, or never had it). */
export interface CoreHistory {
  readonly lines: readonly string[];
  readonly whole: boolean;
}

const lineOf = (text: string): string => text.trimEnd();

/**
 * The view's newest history lines, oldest first, at most `limit`: soft-wrapped rows joined into the line they belong to
 * and trailing blanks trimmed, as hc's `terminal.read` gives them, so the two can be compared line by line.
 */
export function viewHistoryLines(term: WTerm, limit = ANCHOR_LINES + CONTEXT_LINES): string[] {
  const core = term.bridge;
  if (core === null) return [];
  const count = core.getScrollbackCount();
  const lines: string[] = [];
  let line = "";
  // Offset 0 is the newest history row: walk toward the oldest, gathering each line's rows back to front.
  for (let offset = 0; offset < count && lines.length < limit; offset += 1) {
    let row = "";
    const length = core.getScrollbackLineLen(offset);
    for (let col = 0; col < length; col += 1) {
      const cell = core.getScrollbackCell(offset, col);
      if (cell.width === 0) continue;
      row += cell.chars ?? (cell.char === 0 ? " " : String.fromCodePoint(cell.char));
    }
    line = row + line;
    if (core.getScrollbackRowMetadata?.(offset)?.continuesPrevious === true) continue;
    lines.push(lineOf(line));
    line = "";
  }
  if (line !== "" && lines.length < limit) lines.push(lineOf(line));
  return lines.toReversed();
}

/**
 * The core's history as the view lacks it: the lines after the view's newest history line, found by its last
 * ANCHOR_LINES lines. The view's newest line may be the head of a line it wrapped onto its screen, so it is matched as a
 * prefix, and the rest of that line is added. A later repeat of the same lines matches as far back as the repeat goes,
 * the real place as far as both histories go; ties go to the earlier place, so a doubt adds lines twice rather than
 * leave any out. `null` when the view's place is not in `core`.
 */
export function missedLines(view: readonly string[], core: readonly string[]): string[] | null {
  if (view.length === 0) return [...core];
  const anchor = view.slice(-ANCHOR_LINES);
  const last = anchor.length - 1;
  let best: { readonly end: number; readonly reach: number } | null = null;
  for (let end = last; end < core.length; end += 1) {
    if (!(core[end] ?? "").startsWith(anchor[last] ?? "")) continue;
    let matched = true;
    for (let k = 1; k <= last && matched; k += 1) matched = core[end - k] === anchor[last - k];
    if (!matched) continue;
    let reach = anchor.length;
    while (reach < view.length && end - reach >= 0 && core[end - reach] === view[view.length - 1 - reach]) reach += 1;
    if (best === null || reach > best.reach) best = { end, reach };
  }
  if (best === null) return null;
  const head = anchor[last] ?? "";
  const rest = (core[best.end] ?? "").slice(head.length);
  return [...(rest === "" ? [] : [rest]), ...core.slice(best.end + 1)];
}

/** What a reattach adds to the view, from the view's history and the core's (read with readCoreHistory). */
export function backfillOf(view: readonly string[], core: CoreHistory): Backfill {
  const missed = missedLines(view, core.lines);
  if (missed !== null) return missed.length === 0 ? { kind: "none" } : { kind: "recovered", lines: missed };
  // The view's place is not in what the core holds: either the core dropped its oldest history to stay within its bound
  // (hc keeps a few thousand rows) or the read was cut at the rows asked for. What lies between may be missing, and it
  // is said. A `clear` while away reads the same way; nothing tells it apart, so it is said too rather than risk silence.
  return { kind: "gap", lines: core.lines };
}

/**
 * The bytes that put `lines` into the view's history, written after reattachClear has blanked the screen and before the
 * core's repaint: each line from the top, plain, then enough line feeds to carry the last of them above the screen,
 * which is left blank with the cursor home, as the core's own history paint does (ghostty-vt paint()).
 */
export function backfillBytes(lines: readonly string[], rows: number): string {
  if (lines.length === 0) return "";
  return `\u001b[0m\u001b[?7h${lines.join("\r\n")}${"\n".repeat(rows)}\r\u001b[H\u001b[J`;
}

interface Read {
  readonly text: string;
  readonly complete: boolean;
  readonly how: string;
}

const historyOf = (all: Read, screen: Read): string[] | null => {
  if (!all.text.endsWith(screen.text)) return null;
  const above = all.text.slice(0, all.text.length - screen.text.length);
  if (above === "") return [];
  // A line wrapped across the screen's top edge ends the history without its line break: it is a line of its own.
  return (above.endsWith("\n") ? above.slice(0, -1) : above).split("\n").map(lineOf);
};

/**
 * The core's history above its screen, as text: read with `lines` of history and with none, at once, the history
 * being what the first has before the second. Asked again when output landed between the two reads. `full-screen` for
 * a program on the alternate screen, whose screen is read by scrolling it and scrolls nothing into history; `moving`
 * when the core kept printing through every try.
 */
export async function readCoreHistory(
  connection: Pick<HcConnection, "call">,
  address: string,
  lines: number,
  tries = 3,
): Promise<CoreHistory | "full-screen" | "moving"> {
  if (tries === 0) return "moving";
  const [all, screen] = await Promise.all([
    connection.call("terminal.read", { terminal: address, lines }),
    connection.call("terminal.read", { terminal: address, lines: 0 }),
  ]);
  if (all.how === "stitched" || screen.how === "stitched") return "full-screen";
  const history = historyOf(all, screen);
  // hc says incomplete when it holds fewer rows than asked: then this is all of its history.
  if (history !== null) return { lines: history, whole: !all.complete };
  return readCoreHistory(connection, address, lines, tries - 1);
}

const UNKNOWN: Backfill = { kind: "gap", lines: [] };

/**
 * What a reattach to a painted view adds to its history: the core's history read in growing steps until it reaches
 * back to the view's place, or the largest step has been read. Nothing for a full-screen program; a gap with nothing
 * to add when the core could not be read or would not hold still, since then nothing is known to be whole.
 */
export async function catchUp(
  connection: Pick<HcConnection, "call">,
  address: string,
  view: readonly string[],
  steps: readonly number[] = READ_STEPS,
): Promise<Backfill> {
  const [lines, ...larger] = steps;
  if (lines === undefined) return UNKNOWN;
  const core = await readCoreHistory(connection, address, lines).catch(() => "moving" as const);
  if (core === "full-screen") return { kind: "none" };
  if (core === "moving") return UNKNOWN;
  const found = backfillOf(view, core);
  // A whole history (hc holds no more than this read gave) has nothing further back for a larger read to find.
  if (found.kind !== "gap" || larger.length === 0 || core.whole) return found;
  return catchUp(connection, address, view, larger);
}
