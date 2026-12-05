import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect } from "react";
import type { HostSize } from "./host-size.ts";

/** What a hold does to one terminal, apart from when it does it. */
export interface GridHoldParts {
  /** Keeps the grid's element at the box it has now, so wterm fits no new grid; its pane clips what does not fit. */
  readonly pin: () => void;
  /** Gives the element its pane's box again: wterm's own resize observer fits the grid to it, once. */
  readonly unpin: () => void;
  readonly hold: () => void;
  readonly release: () => void;
  readonly frame: (run: () => void) => void;
  readonly after: (ms: number, run: () => void) => void;
}

/**
 * One terminal through a move of its box (#3459, Rex's "hold the grid while it moves, settle once"): the grid keeps its
 * columns and rows and the host hears nothing while the box moves, so the program draws no half-reflowed frames. Once it
 * ends, the element takes its new box in the next frame, wterm refits the grid there, and the frame after that sends the
 * host the one size it settled on, or nothing when the move ended where it began.
 *
 * Every move is a generation: a settle runs only while no move has started since, so a second divider drag that starts
 * before the first has settled (a double-click, a quick grab again) keeps the hold, and only its own end settles.
 */
export class GridHold {
  readonly #parts: GridHoldParts;
  #generation = 0;
  #pinned = false;
  #held = false;

  constructor(parts: GridHoldParts) {
    this.#parts = parts;
  }

  start(): void {
    this.#generation += 1;
    if (!this.#held) {
      this.#held = true;
      this.#parts.hold();
    }
    if (!this.#pinned) {
      this.#pinned = true;
      this.#parts.pin();
    }
  }

  end(): void {
    const generation = this.#generation;
    const current = (): boolean => generation === this.#generation;
    this.#parts.frame(() => {
      if (!current()) return;
      this.#unpin();
      this.#parts.frame(() => {
        if (current()) this.#release();
      });
    });
  }

  /**
   * One step of a gesture with no end event (an iPad Split View width drag): the hold starts or goes on, and the move ends
   * once `quietMs` pass with no further step. Each step is a new generation, so only the last step's wait ends it.
   */
  holdUntilQuiet(quietMs: number): void {
    this.start();
    const generation = this.#generation;
    this.#parts.after(quietMs, () => {
      if (generation === this.#generation) this.end();
    });
  }

  /** The terminal goes while a hold is on: what the hold changed goes back now, and no settle that was due runs. */
  dispose(): void {
    this.#generation += 1;
    this.#unpin();
    this.#release();
  }

  #unpin(): void {
    if (!this.#pinned) return;
    this.#pinned = false;
    this.#parts.unpin();
  }

  #release(): void {
    if (!this.#held) return;
    this.#held = false;
    this.#parts.release();
  }
}

interface Box {
  readonly width: string;
  readonly height: string;
}

/**
 * What moves a terminal's box. `span`: a move with a start and an end, on while `active()` (a divider drag,
 * pane-resizing.ts). `quiet`: each notification is one step of a move with no end event, over once `quietMs` pass with
 * no step (an iPad Split View resize).
 */
export type HoldSignal =
  | {
      readonly kind: "span";
      readonly active: () => boolean;
      readonly subscribe: (listener: () => void) => () => void;
    }
  | { readonly kind: "quiet"; readonly quietMs: number; readonly subscribe: (listener: () => void) => () => void };

/**
 * Holds this terminal's grid and its host size while any of `signals` moves its box, and settles them once when the
 * moves are over: one hold per terminal, however many kinds of move drive it. The
 * element's box is the one its resize observer last saw, so starting a hold reads no layout, however many terminals are
 * open.
 */
export function useGridHold(
  wt: WTerm | null,
  pane: RefObject<HTMLDivElement | null>,
  host: HostSize,
  stream: RefObject<TerminalStream | null>,
  signals: readonly HoldSignal[],
): void {
  useEffect(() => {
    const clip = pane.current;
    if (wt === null || clip === null) return undefined;
    const element = wt.element;
    let seen: Box | null = null;
    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];
      if (size !== undefined)
        seen = size.inlineSize > 0 && size.blockSize > 0 ? { width: `${size.inlineSize}px`, height: `${size.blockSize}px` } : null;
    });
    observer.observe(element);
    let pinned: { readonly to: Box; readonly from: Box & { readonly flex: string; readonly overflow: string } } | null =
      null;
    const hold = new GridHold({
      pin: () => {
        // A terminal in a tab that is not shown has no box to keep.
        if (seen === null) return;
        const { style } = element;
        const from = { width: style.width, height: style.height, flex: style.flex, overflow: clip.style.overflow };
        Object.assign(style, { width: seen.width, height: seen.height, flex: "none" });
        clip.style.overflow = "hidden";
        // Read back, not the px written: the style keeps a fractional box rounded (686.796875px reads 686.797px).
        pinned = { to: { width: style.width, height: style.height }, from };
      },
      unpin: () => {
        if (pinned === null) return;
        const { to, from } = pinned;
        pinned = null;
        const { style } = element;
        // The held grid under an agent's answer (use-held-grid.ts) sets the height itself; a height it set is kept.
        if (style.height === to.height) style.height = from.height;
        if (style.width === to.width) style.width = from.width;
        style.flex = from.flex;
        clip.style.overflow = from.overflow;
      },
      hold: () => host.hold("move"),
      release: () => host.release(stream.current, "move"),
      frame: (run) => void requestAnimationFrame(run),
      after: (ms, run) => void setTimeout(run, ms),
    });
    const stops = signals.map((signal) => {
      if (signal.kind === "quiet") return signal.subscribe(() => hold.holdUntilQuiet(signal.quietMs));
      if (signal.active()) hold.start();
      return signal.subscribe(() => (signal.active() ? hold.start() : hold.end()));
    });
    return () => {
      for (const stop of stops) stop();
      observer.disconnect();
      hold.dispose();
    };
  }, [wt, pane, host, stream, signals]);
}
