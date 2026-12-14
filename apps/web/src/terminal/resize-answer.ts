import { CREDIT_WINDOW_BYTES } from "./replay-hold.ts";

/** The least a shell's answer to a resize may be: a themed prompt redrawn twice, whatever the terminal's width (#2922). */
export const RESIZE_ANSWER_MIN_BYTES = 2 * 1024;
/**
 * The most a program's redraw answering a resize may write unpaced: one credit window, what the core sends before it
 * waits for credit, so a redraw is never cut by the pacer and a flood after a resize still costs one window at most.
 */
export const RESIZE_REDRAW_MAX_BYTES = CREDIT_WINDOW_BYTES;

/** What output arriving after a resize is to the pacer. */
export interface ResizeReading {
  /** The shell answering the resize (a prompt redrawn on SIGWINCH, #2922): not an update still being drawn. */
  readonly answer: boolean;
  /** The program redrawing its screen for the new size: written whole in the frame that takes it (#3430). */
  readonly redraw: boolean;
}

/**
 * Reads output against the view's last resize. A shell answers a resize by redrawing its prompt line (bash and zsh on
 * SIGWINCH: a return, the line blanked, the prompt; about two rows' bytes, a themed prompt a few hundred at any
 * width): within a round trip, up to three rows of the new width or {@link RESIZE_ANSWER_MIN_BYTES}, whichever is
 * more, are that answer, not an update being drawn, so a drag does not keep an update left open held (#2922). A
 * program redrawing in answer to the resize sends screens, past that, and keeps its hold (#757, #2040); one sent in
 * pieces smaller than that falls back to its quiet window.
 *
 * What arrives within that round trip, up to {@link RESIZE_REDRAW_MAX_BYTES}, is the program's redraw for the new
 * size: a full-screen program that redraws without a synchronized update is then drawn as one screen, not from row 0
 * down over several frames with the rows below still blank (#3430). Output past the round trip or the allowance is
 * paced as before (#560).
 */
export class ResizeAnswer {
  #resizedAt = Number.NEGATIVE_INFINITY;
  #answerLeft = 0;
  #redrawLeft = 0;

  /** The view resized to `cols` columns at `now`. */
  resized(cols: number, now: number): void {
    this.#resizedAt = now;
    this.#answerLeft = Math.max(3 * cols, RESIZE_ANSWER_MIN_BYTES);
    this.#redrawLeft = RESIZE_REDRAW_MAX_BYTES;
  }

  /** Reads `size` bytes arriving at `now`, over a link whose reply takes `roundTrip` ms. */
  read(size: number, now: number, roundTrip: number): ResizeReading {
    const within = now - this.#resizedAt <= roundTrip;
    const answer = within && size <= this.#answerLeft;
    if (answer) this.#answerLeft -= size;
    const redraw = within && size <= this.#redrawLeft;
    if (redraw) this.#redrawLeft -= size;
    return { answer, redraw };
  }
}
