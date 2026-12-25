import type { HcConnection } from "@doriface/client";
import type { WTerm } from "@wterm/react";

/**
 * A reattach to a view the core painted asks for the screen alone (#1997), so the rows that scrolled off the core's
 * screen while the line was down (the view's own last screen among them) would never reach the view (#2033). hc's
 * attach has no position to resume from (herdrdev/herdr-core#233), so the view finds the place itself: it reads the
 * core's history as text (`terminal.read`), finds where its own history ends in it, and writes what follows into its
 * history before the core repaints the screen. Only when the core's history no longer reaches back that far is
 * anything missing, and only then is it said (history-gap-notice.ts).
 *
 * The read is answered after the attach, so it can see a later moment than the repaint: output in between (what was
 * typed while the line was down) or the view's size taking effect moves the repaint's top rows into the core's history.
 * Those rows are in the read and in the repaint both, so the read's history is cut where the repaint's screen begins
 * (#3655).
 */

/** How many of the view's newest history lines must be found in the core's, in order. */
const ANCHOR_LINES = 40;
/** How far back past the anchor a match is compared, to tell the real place from a later repeat of the same lines. */
const CONTEXT_LINES = 400;
/** The history rows asked of the core: a small read first, a larger one when the view's place lies further back. */
export const READ_STEPS = [500, 5_000] as const;
/** The fewest written lines a view must have held for a history to be said to begin with them (#5290). */
const SCREEN_LINES = 5;

/** Where a view left off: its newest history lines, and its screen, both joined as hc's `terminal.read` joins them. */
export interface LeftOff {
  readonly history: readonly string[];
  readonly screen: readonly string[];
}

/** What a reattach found: nothing to add, the rows it adds, or rows added with the older part still missing. */
export type Backfill =
  | { readonly kind: "none" }
  | { readonly kind: "recovered"; readonly lines: readonly string[] }
  | { readonly kind: "gap"; readonly lines: readonly string[] };

/** The core's history above its screen, as joined lines; `whole`: hc holds no history older than these. */
export interface CoreHistory {
  readonly lines: readonly string[];
  readonly whole: boolean;
  /** `whole`, and hc never dropped any: these lines go back to the terminal's first. */
  readonly intact: boolean;
  /** The core's screen under that history, from the same read. */
  readonly screen: readonly string[];
}

type Grid = NonNullable<WTerm["bridge"]>;
type Cell = ReturnType<Grid["getCell"]>;

const lineOf = (text: string): string => text.trimEnd();
const textOf = (cell: Cell): string =>
  cell.width === 0 ? "" : (cell.chars ?? (cell.char === 0 ? " " : String.fromCodePoint(cell.char)));

/** Where the view stands before a reattach writes to it. */
export function leftOffOf(term: WTerm): LeftOff {
  return term.bridge === null
    ? { history: [], screen: [] }
    : { history: historyLinesOf(term.bridge, ANCHOR_LINES + CONTEXT_LINES), screen: screenLinesOf(term.bridge) };
}

/** A grid's screen, top line first, joined as {@link historyLinesOf} joins its history. */
function screenLinesOf(grid: Grid): string[] {
  const lines: string[] = [];
  for (let row = 0; row < grid.getRows(); row += 1) {
    let text = "";
    for (let col = 0; col < grid.getCols(); col += 1) text += textOf(grid.getCell(row, col));
    if (row > 0 && grid.getRowMetadata?.(row)?.continuesPrevious === true) text = (lines.pop() ?? "") + text;
    lines.push(text);
  }
  return lines.map(lineOf);
}

/**
 * The view's newest history lines, oldest first, at most `limit`: soft-wrapped rows joined into the line they belong to
 * and trailing blanks trimmed, as hc's `terminal.read` gives them, so the two can be compared line by line.
 */
export function viewHistoryLines(term: WTerm, limit = ANCHOR_LINES + CONTEXT_LINES): string[] {
  return term.bridge === null ? [] : historyLinesOf(term.bridge, limit);
}

/** A grid's newest history lines, oldest first, at most `limit`, joined as {@link viewHistoryLines} joins them. */
export function historyLinesOf(core: Grid, limit: number): string[] {
  const count = core.getScrollbackCount();
  const lines: string[] = [];
  let line = "";
  // Offset 0 is the newest history row: walk toward the oldest, gathering each line's rows back to front.
  for (let offset = 0; offset < count && lines.length < limit; offset += 1) {
    let row = "";
    const length = core.getScrollbackLineLen(offset);
    for (let col = 0; col < length; col += 1) row += textOf(core.getScrollbackCell(offset, col));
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
export function backfillOf(view: readonly string[], core: Pick<CoreHistory, "lines" | "whole">): Backfill {
  const missed = missedLines(view, core.lines);
  if (missed !== null) return missed.length === 0 ? { kind: "none" } : { kind: "recovered", lines: missed };
  // The view's place is not in what the core holds: either the core dropped its oldest history to stay within its bound
  // (hc keeps a few thousand rows) or the read was cut at the rows asked for. What lies between may be missing, and it
  // is said. A `clear` while away reads the same way; nothing tells it apart, so it is said too rather than risk silence.
  return { kind: "gap", lines: core.lines };
}

/**
 * What a reattach adds to a view that stood at `view`. Its place is found by its newest ANCHOR_LINES history lines. With
 * fewer, a blank line or a prompt that came again would pass for it (#5293), so it is sought only in a core that dropped
 * nothing, where the earliest match is the place. Such a view still holds its terminal's first lines, or the first since
 * a `clear` dropped the rest on both sides: then the core begins with all the view holds. Otherwise lines are missing. A
 * core with no history has nothing to add to a view without any (#5290): the repaint draws all there is.
 */
function missedBy(view: LeftOff, core: CoreHistory): Backfill {
  const { history, screen } = view;
  if (history.length >= ANCHOR_LINES || core.intact) return backfillOf(history, core);
  if (history.length + core.lines.length === 0) return { kind: "none" };
  if (!core.whole || !beginsWith([...core.lines, ...core.screen], [...history, ...screen]))
    return { kind: "gap", lines: core.lines };
  const lines = core.lines.slice(history.length);
  return lines.length === 0 ? { kind: "none" } : { kind: "recovered", lines };
}

/**
 * Whether `lines` begin with what a view held. Fewer than SCREEN_LINES written lines do not show it: a prompt alone begins
 * every command line. The last written line may have grown since, so it is matched as a prefix.
 */
function beginsWith(lines: readonly string[], held: readonly string[]): boolean {
  if (held.filter((line) => line !== "").length < SCREEN_LINES) return false;
  const last = held.findLastIndex((line) => line !== "");
  return (
    (lines[last] ?? "").startsWith(held[last] ?? "") && held.slice(0, last).every((line, at) => lines[at] === line)
  );
}

/**
 * Whether the screen the reattach's first paint drew (repaint-lines.ts) is the end of what was read: then nothing was
 * printed between the two. Its last line may have grown since, a prompt that took what was typed, so it is a prefix.
 */
function endsWith(read: readonly string[], repaint: readonly string[]): boolean {
  const from = read.length - repaint.length;
  const last = repaint.length - 1;
  if (last < 0 || from < 0) return false;
  return repaint.every((line, row) => (row === last ? read[from + row]?.startsWith(line) : read[from + row] === line));
}

/**
 * Where the repaint begins in a read made after it was taken, which holds its place whatever was drawn over since: the
 * last place where more than the upper half of its written lines stands unbroken. An agent at work redraws the last rows
 * of its screen all the time, never the first. The last place, since an earlier one can be a print of the same view, and
 * the lines behind it would be cut; one behind the true place only shows a few lines twice. Found nowhere, it is taken to
 * stand at the end if any of its lines does there.
 */
function placeOf(repaint: readonly string[], read: readonly string[]): number {
  const written = repaint.flatMap((line, row) => (line === "" ? [] : [row]));
  const upper = written.slice(0, Math.floor(written.length / 2) + 1);
  // One line, a prompt, stands anywhere.
  const place =
    written.length > 1 ? read.findLastIndex((_, at) => upper.every((row) => read[at + row] === repaint[row])) : -1;
  if (place !== -1) return place;
  // Rows erased since make the read shorter, and its end is history: where nothing of the repaint stands, nothing is cut.
  const end = Math.max(0, read.length - repaint.length);
  return written.some((row) => read[end + row] === repaint[row]) ? end : read.length;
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
  // hc says incomplete when the read reaches past what it still holds: it has dropped older lines. A complete read with
  // fewer lines than asked is all there ever was (measured with hc 0.1.23).
  if (history !== null) {
    const intact = all.complete && history.length < lines;
    return {
      lines: history,
      whole: intact || !all.complete,
      intact,
      screen: screen.text.split("\n").map(lineOf),
    };
  }
  return readCoreHistory(connection, address, lines, tries - 1);
}

const UNKNOWN: Backfill = { kind: "gap", lines: [] };

interface ReadBack {
  readonly found: Backfill;
  /** The read `found` came from; null when there was none to use. */
  readonly core: CoreHistory | null;
}

async function readBack(
  connection: Pick<HcConnection, "call">,
  address: string,
  view: LeftOff,
  steps: readonly number[],
): Promise<ReadBack> {
  const [lines, ...larger] = steps;
  if (lines === undefined) return { found: UNKNOWN, core: null };
  const core = await readCoreHistory(connection, address, lines).catch(() => "moving" as const);
  if (core === "full-screen") return { found: { kind: "none" }, core: null };
  if (core === "moving") return { found: UNKNOWN, core: null };
  const found = missedBy(view, core);
  // A whole history (hc holds no more than this read gave) has nothing further back for a larger read to find.
  if (found.kind !== "gap" || larger.length === 0 || core.whole) return { found, core };
  return readBack(connection, address, view, larger);
}

/**
 * What a reattach to a painted view adds to its history: the core's history read in growing steps until it reaches
 * back to the view's place, or the largest step has been read, up to where `repaint` (the screen the reattach's first
 * paint draws; null when it is not known) begins. Nothing for a full-screen program; a gap with nothing to add when the
 * core could not be read or would not hold still, since then nothing is known to be whole.
 *
 * Where the repaint begins is looked for in all that was read. The core gives as its screen the last lines written, one
 * for each row, so with empty rows under them, the cursor's or more after a `clear`, it holds lines from above the painted
 * screen (#5296, #5299).
 *
 * The core can also answer the read before it takes the repaint: what a program prints in between has left the repaint's
 * screen and is not in what was read. A read asked for once the repaint is here can only be newer, so unless the repaint is
 * the end of the first read, the history is read once more. A screen drawn over as a whole meanwhile is in neither read:
 * then some lines can come twice.
 */
export async function catchUp(
  connection: Pick<HcConnection, "call">,
  address: string,
  view: LeftOff,
  repaint: Promise<readonly string[] | null> = Promise.resolve(null),
): Promise<Backfill> {
  const { found, core } = await readBack(connection, address, view, READ_STEPS);
  if (core === null) return found;
  const shown = await repaint;
  if (shown === null) return found;
  const painted = written(shown);
  const first = written([...core.lines, ...core.screen]);
  if (endsWith(first, painted)) return above(view, core, first, first.length - painted.length);
  const again = await readBack(connection, address, view, READ_STEPS);
  if (again.core === null) return { kind: "gap", lines: "lines" in found ? found.lines : [] };
  const newer = written([...again.core.lines, ...again.core.screen]);
  return above(view, again.core, newer, placeOf(painted, newer));
}

/** `lines` without the empty ones at their end. */
const written = (lines: readonly string[]): readonly string[] =>
  lines.slice(0, lines.findLastIndex((line) => line !== "") + 1);

/** What the view misses of the lines `read` above `place`, where the repaint begins. */
const above = (view: LeftOff, core: CoreHistory, read: readonly string[], place: number): Backfill =>
  missedBy(view, { ...core, lines: read.slice(0, place), screen: read.slice(place) });
