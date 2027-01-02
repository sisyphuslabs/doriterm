import type { WTerm } from "@wterm/react";
import { type CellAt, type CellSource, linkAt, type TerminalLink } from "./links.ts";
import { shownCellWidth } from "./pty-fit-scale.ts";

/** The key that makes a click open a link, as in Ghostty: Cmd on a Mac, Ctrl elsewhere. */
export const opensLinks = (event: MouseEvent | KeyboardEvent): boolean =>
  navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;

/** The cell under a point, from the grid's own geometry: rows above the grid are the scrollback, row 0 the oldest kept. */
function cellAt(wt: WTerm, x: number, y: number): CellAt | null {
  const bridge = wt.bridge;
  const grid = wt.element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  if (bridge === null || grid === null) return null;
  const box = grid.getBoundingClientRect();
  const cellWidth = shownCellWidth(wt.element) || 0;
  if (cellWidth <= 0 || box.height <= 0) return null;
  const col = Math.floor((x - box.left) / cellWidth);
  if (col < 0 || col >= wt.cols) return null;
  const row = bridge.getScrollbackCount() + Math.floor((y - box.top) / box.height);
  return { row, col };
}

/** The link under a point, or null; a pointer on the second half of a wide glyph reads the glyph's own cell. */
export function linkUnder(wt: WTerm, x: number, y: number): TerminalLink | null {
  const bridge = wt.bridge;
  const at = cellAt(wt, x, y);
  if (bridge === null || at === null) return null;
  const core: CellSource = bridge;
  return linkAt(core, at) ?? (at.col > 0 ? linkAt(core, { row: at.row, col: at.col - 1 }) : null);
}

/** Where each run of a link is drawn, relative to the terminal's wrapper, to underline it. */
export function underlines(wt: WTerm, link: TerminalLink): { left: number; top: number; width: number }[] {
  const bridge = wt.bridge;
  const grid = wt.element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const wrapper = wt.element.parentElement;
  if (bridge === null || grid === null || wrapper === null) return [];
  const box = grid.getBoundingClientRect();
  const origin = wrapper.getBoundingClientRect();
  const cellWidth = shownCellWidth(wt.element) || 0;
  const history = bridge.getScrollbackCount();
  return link.runs.map((run) => ({
    left: box.left - origin.left + run.start * cellWidth,
    top: box.top - origin.top + (run.row - history + 1) * box.height - 2,
    width: (run.end - run.start) * cellWidth,
  }));
}
