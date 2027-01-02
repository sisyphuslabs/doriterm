import { CREDIT_WINDOW_BYTES } from "./replay-hold.ts";

/** At most this much output is written to a terminal per paint: a flood costs each frame a bounded slice (#560). */
export const FRAME_BYTES = 16 * 1024;

/** Catching up, a queue deeper than this at the start of a frame is a backlog: it is caught up in that frame (D5). */
export const CATCHUP_THRESHOLD = 2 * FRAME_BYTES;

/** The most a catch-up frame writes, as one batch: one credit window of the stream (D5). */
export const CATCHUP_FRAME_BYTES = CREDIT_WINDOW_BYTES;

/** Coming back to the app or attaching: how much its catch-up frames may write, and have written. */
export class CatchUp {
  #left: { readonly budget: number; written: number } | null = null;

  /** Begins with `queued` bytes waiting: the backlog, or one credit window if that is larger. */
  start(queued: number): void {
    this.#left = { budget: Math.max(queued, CATCHUP_FRAME_BYTES), written: 0 };
  }

  /** A frame's budget: a catch-up frame's while catching up a backlog, else a frame's bytes. */
  budget(queued: number): number {
    const left = this.#left;
    if (left === null) return FRAME_BYTES;
    if (left.written < left.budget && queued > CATCHUP_THRESHOLD) return CATCHUP_FRAME_BYTES;
    this.#left = null;
    return FRAME_BYTES;
  }

  /** What a catch-up frame wrote. */
  wrote(bytes: number): void {
    if (this.#left !== null) this.#left.written += bytes;
  }

  stop(): void {
    this.#left = null;
  }
}
