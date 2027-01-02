/** A cell of the terminal model as wterm's core reports it (`CellData`): the code point, the grapheme, the width. */
export interface ScreenCell {
  readonly char: number;
  readonly chars?: string | undefined;
  readonly width?: number | undefined;
}

export interface CursorPosition {
  readonly row: number;
  readonly col: number;
}

/** What the predictor reads from the terminal model; S6 adapts `wt.bridge` to it. It only ever reads. */
export interface PredictionScreen {
  cursor(): CursorPosition;
  cell(row: number, col: number): ScreenCell;
  cols(): number;
  rows(): number;
  altScreen(): boolean;
}

/** What a consumer (the overlay) gets of a prediction: where to draw which glyph over how many cells. */
export interface PredictedCell {
  readonly row: number;
  readonly col: number;
  readonly text: string;
  readonly width: 1 | 2;
}

export interface Prediction extends PredictedCell {
  readonly epoch: number;
  /** Order of the keys as sent; the program answers them in this order, which is what a causal ack rests on. */
  readonly seq: number;
  readonly sentAt: number;
  /**
   * Whether the echo of this cell proves the program echoes: not for a blank, nor where the cell already showed the
   * same text before the key (mosh `CorrectNoCredit`, terminaloverlay.cc:91-109), since either matches with no echo.
   */
  readonly credit: boolean;
  /**
   * The row whose last column the predictor's own wrap left, when this cell is on a row that wrap carried the predicted
   * cursor to; null for any other cell.
   */
  readonly wrapFrom: number | null;
}

export const cellText = (cell: ScreenCell): string =>
  cell.chars ?? (cell.char === 0 ? " " : String.fromCodePoint(cell.char));

export const shows = (cell: ScreenCell, text: string, width: number): boolean =>
  cellText(cell) === text && (cell.width ?? 1) === width;

export const movedBack = (each: Prediction, by: number): Prediction => ({ ...each, col: each.col - by });

export const published = ({ row, col, text, width }: PredictedCell): PredictedCell => ({ row, col, text, width });

/**
 * How many of `keys` the program left without an echo: it answers in order, so a later key standing where the first one
 * belongs says that those before it will not come. Told only on one row, where moving the rest back is a shift.
 */
export function skippedBy(keys: readonly Prediction[], screen: PredictionScreen): number {
  const { row, col } = screen.cursor();
  const first = keys[0];
  if (first === undefined || first.row !== row || first.col >= col) return 0;
  if (keys.some((each) => each.row !== row)) return 0;
  const cell = screen.cell(row, first.col);
  return Math.max(
    0,
    keys.findIndex((each) => each.credit && shows(cell, each.text, each.width)),
  );
}

/**
 * The host is past a wrap to `row`: how many predictions still wait in the row above, up to its last column, as blanks that
 * show already. Their echo proves nothing (`credit`), but the cursor beyond them does, so they go without a judgement
 * (#5728).
 */
export function blanksAbove(predictions: readonly Prediction[], row: number, screen: PredictionScreen): number {
  const next = predictions.findIndex((each) => each.row !== row - 1);
  const above = next === -1 ? predictions : predictions.slice(0, next);
  const last = above.at(-1);
  if (last === undefined || last.col + last.width !== screen.cols()) return 0;
  return above.every((each) => shows(screen.cell(each.row, each.col), each.text, each.width)) ? above.length : 0;
}

/** The {@link Prediction.wrapFrom} of a cell at `at`, predicted right after `last`. */
export function wrapBehind(last: Prediction, at: CursorPosition, cols: number): number | null {
  if (last.wrapFrom !== null && last.row === at.row) return last.wrapFrom;
  const wrapped = at.col === 0 && at.row === last.row + 1 && last.col + last.width === cols;
  return wrapped ? (last.wrapFrom ?? last.row) : null;
}

/** The cells to draw of the predictions up to an epoch: the same array until either changes. */
export class DrawnCells {
  #from: readonly Prediction[] = [];
  #upTo = Number.NEGATIVE_INFINITY;
  #cells: readonly PredictedCell[] = [];

  of(predictions: readonly Prediction[], upTo: number): readonly PredictedCell[] {
    if (this.#from === predictions && this.#upTo === upTo) return this.#cells;
    this.#from = predictions;
    this.#upTo = upTo;
    this.#cells = predictions.filter((each) => each.epoch <= upTo).map(published);
    return this.#cells;
  }
}
