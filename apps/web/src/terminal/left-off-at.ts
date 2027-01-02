import { loadGhosttyCore } from "@doriface/ghostty-wasm";
import type { WTerm } from "@wterm/react";
import type { GhosttyCore } from "@wterm/ghostty";
import { type LeftOff, leftOffOf, screenLinesOf, textOf, viewHistoryLines } from "./history-backfill.ts";

type Grid = NonNullable<WTerm["bridge"]>;
type Cell = ReturnType<Grid["getCell"]>;
interface GridSize {
  readonly cols: number;
  readonly rows: number;
}

/** A wide character that did not fit leaves a filler at its row's end, which comes again by itself. */
const rowOf = (cells: readonly Cell[]): string =>
  cells.map((cell) => (cell.spacerHead === true ? "" : textOf(cell))).join("");

/** The bytes that draw the grid's newest history lines and its screen on another grid of its size. */
function redrawn(grid: Grid): string {
  const rows: { readonly text: string; readonly continues: boolean }[] = [];
  const history = viewHistoryLines({ bridge: grid }).length;
  // Whole lines, newest first: as many as a view's place is looked for with.
  for (let offset = 0, lines = 0; offset < grid.getScrollbackCount() && lines < history; offset += 1) {
    const continues = grid.getScrollbackRowMetadata?.(offset)?.continuesPrevious === true;
    const cells = Array.from({ length: grid.getScrollbackLineLen(offset) }, (_, col) =>
      grid.getScrollbackCell(offset, col),
    );
    rows.push({ text: rowOf(cells), continues });
    if (!continues) lines += 1;
  }
  rows.reverse();
  for (let row = 0; row < grid.getRows(); row += 1)
    rows.push({
      text: rowOf(Array.from({ length: grid.getCols() }, (_, col) => grid.getCell(row, col))),
      continues: grid.getRowMetadata?.(row)?.continuesPrevious === true,
    });
  const drawn = rows.map(({ text, continues }, at) => {
    const wraps = rows[at + 1]?.continues === true;
    return `${at === 0 || continues ? "" : "\r\n"}${wraps ? text : text.trimEnd()}`;
  });
  const { row, col } = grid.getCursor();
  return `${drawn.join("")}\u001b[${row + 1};${col + 1}H`;
}

/**
 * Where the view would stand on a grid of another size: where a grid's history ends and its screen begins depends on it
 * (#5540). Worked out on a grid of its own from what the view holds at the call. The view itself is left alone: a resize
 * there ends a selection of all its text and sets its rows up anew, also when no repaint ever comes.
 */
export async function leftOffAt(
  term: Pick<WTerm, "bridge">,
  size: GridSize,
  load: () => Promise<GhosttyCore> = () => loadGhosttyCore(),
): Promise<LeftOff> {
  const own = leftOffOf(term);
  const { bridge } = term;
  if (bridge === null) return own;
  const { cols, rows } = { cols: bridge.getCols(), rows: bridge.getRows() };
  const bytes = redrawn(bridge);
  try {
    const grid = await load();
    try {
      grid.init(cols, rows);
      grid.writeString(bytes);
      grid.resize(size.cols, size.rows);
      return { history: viewHistoryLines({ bridge: grid }), screen: screenLinesOf(grid) };
    } finally {
      grid.dispose();
    }
  } catch {
    return own;
  }
}
