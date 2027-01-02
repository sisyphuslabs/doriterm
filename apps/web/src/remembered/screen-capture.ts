import type { WTerm } from "@wterm/react";
import { type CachedScreen, TAIL_LINES } from "../storage/screen-cache.ts";

type Grid = NonNullable<WTerm["bridge"]>;
type Cell = ReturnType<Grid["getCell"]>;

const DEFAULT_COLOR = 256;
/** wterm's cell flags, each with the SGR parameter that sets it. */
const FLAGS = [
  [0x01, "1"],
  [0x02, "2"],
  [0x04, "3"],
  [0x10, "5"],
  [0x20, "7"],
  [0x40, "8"],
  [0x80, "9"],
] as const;
const UNDERLINE = 0x08;
/** The flags that show on a cell without a character: underline, inverse and strike. */
const SHOWS_ON_BLANK = UNDERLINE | 0x20 | 0x80;
const UNDERLINES = { none: "", single: ";4", double: ";4:2", curly: ";4:3", dotted: ";4:4", dashed: ";4:5" } as const;

const underlineOf = ({ flags, underlineStyle, underlineRgb: rgb }: Cell): string => {
  const line = UNDERLINES[underlineStyle ?? ((flags & UNDERLINE) === 0 ? "none" : "single")];
  return line === "" || rgb === undefined ? line : `${line};58;2;${(rgb >> 16) & 255};${(rgb >> 8) & 255};${rgb & 255}`;
};

const color = (on: "38" | "48", index: number, rgb: number | undefined): string => {
  if (rgb !== undefined) return `;${on};2;${(rgb >> 16) & 255};${(rgb >> 8) & 255};${rgb & 255}`;
  return index === DEFAULT_COLOR ? "" : `;${on};5;${index}`;
};

function styleOf(cell: Cell): string {
  const flags = FLAGS.map(([bit, sgr]) => ((cell.flags & bit) === 0 ? "" : `;${sgr}`)).join("");
  return `\u001b[0${flags}${underlineOf(cell)}${color("38", cell.fg, cell.fgRgb)}${color("48", cell.bg, cell.bgRgb)}m`;
}

/** A cell holds what was printed; a control character in one would be run when the screen is written back. */
const printed = (char: string): string => (/\p{Cc}/u.test(char) || char === "" ? " " : char);
const textOf = (cell: Cell): string => printed(cell.chars ?? String.fromCodePoint(cell.char));

const isBlank = (cell: Cell): boolean =>
  textOf(cell) === " " && cell.bg === DEFAULT_COLOR && cell.bgRgb === undefined && (cell.flags & SHOWS_ON_BLANK) === 0;

/** One row as the bytes that draw it. A row that `wraps` is kept to its last column, so that writing it wraps again. */
function rowText(cells: readonly Cell[], wraps: boolean): string {
  const end = wraps ? cells.length : cells.findLastIndex((cell) => cell.width !== 0 && !isBlank(cell)) + 1;
  let text = "";
  let style = "\u001b[0m";
  for (const cell of cells.slice(0, end)) {
    // The second half of a wide character, and the filler before one that did not fit, come with the character itself.
    if (cell.width === 0 || cell.spacerHead === true) continue;
    const next = styleOf(cell);
    if (next !== style) text += next;
    style = next;
    text += textOf(cell);
  }
  return style === "\u001b[0m" ? text : `${text}\u001b[0m`;
}

/** The newest `limit` lines above the screen, oldest first, soft-wrapped rows joined. */
function tailOf(grid: Grid, limit: number): string[] {
  const lines: string[] = [];
  let line = "";
  // The newest row may run on onto the screen; it is still a line of its own here.
  let wraps = false;
  for (let offset = 0; offset < grid.getScrollbackCount() && lines.length < limit; offset += 1) {
    const cells = Array.from({ length: grid.getScrollbackLineLen(offset) }, (_, col) =>
      grid.getScrollbackCell(offset, col),
    );
    line = rowText(cells, wraps) + line;
    wraps = grid.getScrollbackRowMetadata?.(offset)?.continuesPrevious === true;
    if (wraps) continue;
    lines.push(line);
    line = "";
  }
  // The history was cut inside its oldest line: what is left of it is kept.
  if (wraps && lines.length < limit) lines.push(line);
  return lines.toReversed();
}

/** What `grid` shows, with its colors, as {@link replayOf} writes it back. */
export function captureScreen(grid: Grid): CachedScreen {
  const [cols, rows] = [grid.getCols(), grid.getRows()];
  let screen = "";
  for (let row = 0; row < rows; row += 1) {
    const wraps = row + 1 < rows && grid.getRowMetadata?.(row + 1)?.continuesPrevious === true;
    screen += rowText(
      Array.from({ length: cols }, (_, col) => grid.getCell(row, col)),
      wraps,
    );
    if (row + 1 < rows && !wraps) screen += "\r\n";
  }
  const { row, col, visible } = grid.getCursor();
  return { cols, rows, tail: tailOf(grid, TAIL_LINES), screen, cursor: { row, col, visible } };
}

/** The bytes that draw `kept` on a new terminal of this size. */
export function replayOf(kept: CachedScreen, size: Pick<CachedScreen, "cols" | "rows">): string {
  const { row, col, visible } = kept.cursor;
  // On a screen of another size the rows are elsewhere: the cursor stays after the last one.
  const cursor = size.rows === kept.rows && size.cols === kept.cols ? `\u001b[${row + 1};${col + 1}H` : "";
  return `${kept.tail.map((line) => `${line}\r\n`).join("")}${kept.screen}${cursor}${visible ? "" : "\u001b[?25l"}`;
}

/** Takes all of it away again, history included, before the core's own first paint. */
export const REMEMBERED_CLEAR = "\u001b[0m\u001b[H\u001b[2J\u001b[3J\u001b[?25h";
