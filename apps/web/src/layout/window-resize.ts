import type { HoldSignal } from "../terminal/grid-hold.ts";
import { MEDIUM_MIN } from "./tier-edges.ts";

/**
 * How long the window's width must stay put before a resize counts as over. iPadOS Split View, Slide Over and Stage
 * Manager, and a desktop window dragged by its edge, resize the page step by step with no event at the end (#3459 P1).
 */
export const WINDOW_SETTLE_MS = 150;

/**
 * The quiet period for a stop within EDGE_BAND px of the phone/desktop edge (600). A drag that pauses there for a moment
 * on its way across settled at that width and swapped the whole shell to the phone and back (#3581); a longer wait
 * there keeps the shell it has. A stop that rests outside the band, an iPad's 1/2 Split View (586) included, settles at
 * the usual pace.
 */
export const EDGE_SETTLE_MS = 450;
const EDGE_BAND = 12;

/** How long the window must stay at `width` before a resize counts as over. */
export const settleAfter = (width: number): number =>
  Math.abs(width - MEDIUM_MIN) <= EDGE_BAND ? EDGE_SETTLE_MS : WINDOW_SETTLE_MS;

export interface WindowResizeDeps {
  readonly width: () => number;
  /**
   * Whether the page is out of view, or came back into view a moment ago: a resize then is no gesture anyone watches.
   * WebKit delivers the resize of a box changed while away after the page is visible again.
   */
  readonly away: () => boolean;
  /**
   * The screen's orientation (`screen.orientation.type`; empty where the engine has none). A device turned on its side
   * changes it; a Split View divider, Stage Manager or a desktop window's edge never does, however wide the window goes.
   */
  readonly orientation: () => string;
  readonly after: (ms: number, run: () => void) => void;
  readonly frame: (run: () => void) => void;
}

/**
 * A live change of the window's width as one gesture (Rex's motion rules 2 and 3): each step is a new generation, and
 * the gesture settles once, when WINDOW_SETTLE_MS pass with no later step; a settle whose generation is no longer the
 * latest does nothing, so a quick crossing of several widths settles at the last one only. A change of height alone (a
 * soft keyboard, a browser bar) is no gesture, nor is a resize while the page is out of view (a rotation or a toolbar
 * that moved while the app was away, #2987), nor a rotation on screen: the system turns the page in one step, and a
 * terminal held at its upright box would show its old width, clipped, until the quiet period ran out (#3588). Those are
 * passed on at once.
 *
 * The settle comes in two steps. The window's shape (the width tier, which shell is drawn) settles first; the grids
 * held while the window moved settle two frames later, once the shell the new tier brings has been laid out, so each
 * terminal fits its final box once. Released with the shape, a grid fitted the box of the shell still on its way out
 * and sent the host that size, then the final one (49 columns, then 69, on an iPad going to 2/3).
 */
export class WindowResize {
  readonly #deps: WindowResizeDeps;
  #width: number;
  #orientation: string;
  #generation = 0;
  #shapeHeld = false;
  #moving = false;
  readonly #listeners = new Set<() => void>();
  readonly #shapes = new Set<() => void>();
  readonly #immediate = new Set<() => void>();

  constructor(deps: WindowResizeDeps) {
    this.#deps = deps;
    this.#width = deps.width();
    this.#orientation = deps.orientation();
  }

  /** The window fired `resize`. */
  resized(): void {
    const width = this.#deps.width();
    const orientation = this.#deps.orientation();
    const rotated = orientation !== this.#orientation;
    this.#orientation = orientation;
    if (!this.#moving && (width === this.#width || rotated || this.#deps.away())) {
      this.#width = width;
      for (const listener of this.#immediate) listener();
      return;
    }
    this.#width = width;
    this.#generation += 1;
    this.#shapeHeld = true;
    this.#moving = true;
    const generation = this.#generation;
    this.#deps.after(settleAfter(width), () => this.#settle(generation));
    for (const listener of this.#listeners) listener();
  }

  /** Whether the window's shape waits for a width change to settle. */
  get shapeHeld(): boolean {
    return this.#shapeHeld;
  }

  /** Whether the terminals' grids wait: from the first step until the settled shape has been laid out. */
  get moving(): boolean {
    return this.#moving;
  }

  /** Each step of a gesture, and the grids' settle (`moving` false again). */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** The window's shape settling (`shapeHeld` false again). */
  onShape(listener: () => void): () => void {
    this.#shapes.add(listener);
    return () => void this.#shapes.delete(listener);
  }

  /** A resize that is no gesture (no width changed, or the page is out of view), passed on as it comes. */
  onImmediate(listener: () => void): () => void {
    this.#immediate.add(listener);
    return () => void this.#immediate.delete(listener);
  }

  #settle(generation: number): void {
    const current = (): boolean => generation === this.#generation;
    if (!current()) return;
    this.#shapeHeld = false;
    for (const listener of this.#shapes) listener();
    this.#deps.frame(() =>
      this.#deps.frame(() => {
        if (!current()) return;
        this.#moving = false;
        for (const listener of this.#listeners) listener();
      }),
    );
  }
}

let shared: WindowResize | null = null;

/** The page's window, watched from the first ask. */
export function windowResize(): WindowResize {
  if (shared !== null) return shared;
  let shownAt = Number.NEGATIVE_INFINITY;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") shownAt = performance.now();
  });
  const made = new WindowResize({
    width: () => window.innerWidth,
    away: () => document.visibilityState === "hidden" || performance.now() - shownAt < WINDOW_SETTLE_MS,
    orientation: () => window.screen.orientation?.type ?? "",
    after: (ms, run) => void setTimeout(run, ms),
    frame: (run) => void requestAnimationFrame(run),
  });
  window.addEventListener("resize", () => made.resized());
  shared = made;
  return made;
}

/** A window width change as a terminal's grid hold (grid-hold.ts): the grid and the host size wait for its settle. */
export const WINDOW_RESIZE: HoldSignal = {
  kind: "span",
  active: () => windowResize().moving,
  subscribe: (listener) => windowResize().subscribe(listener),
};
