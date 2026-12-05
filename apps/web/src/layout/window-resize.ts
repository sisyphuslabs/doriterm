import type { HoldSignal } from "../terminal/grid-hold.ts";

/**
 * How long the window's width must stay put before a resize counts as over. iPadOS Split View, Slide Over and Stage
 * Manager, and a desktop window dragged by its edge, resize the page step by step with no event at the end (#3459 P1).
 */
export const WINDOW_SETTLE_MS = 150;

export interface WindowResizeDeps {
  readonly width: () => number;
  /** Whether the page is out of view: a resize then is no gesture anyone watches. */
  readonly hidden: () => boolean;
  readonly after: (ms: number, run: () => void) => void;
}

/**
 * A live change of the window's width as one gesture (Rex's motion rules 2 and 3): each step is a new generation, and
 * the gesture settles once, when WINDOW_SETTLE_MS pass with no later step; a settle whose generation is no longer the
 * latest does nothing, so a quick crossing of several widths settles at the last one only. A change of height alone (a
 * soft keyboard, a browser bar) is no gesture, nor is a resize while the page is out of view (a rotation or a toolbar
 * that moved while the app was away, #2987): those are passed on at once.
 */
export class WindowResize {
  readonly #deps: WindowResizeDeps;
  #width: number;
  #generation = 0;
  #moving = false;
  readonly #listeners = new Set<() => void>();
  readonly #immediate = new Set<() => void>();

  constructor(deps: WindowResizeDeps) {
    this.#deps = deps;
    this.#width = deps.width();
  }

  /** The window fired `resize`. */
  resized(): void {
    const width = this.#deps.width();
    if (!this.#moving && (width === this.#width || this.#deps.hidden())) {
      this.#width = width;
      for (const listener of this.#immediate) listener();
      return;
    }
    this.#width = width;
    this.#generation += 1;
    this.#moving = true;
    const generation = this.#generation;
    this.#deps.after(WINDOW_SETTLE_MS, () => this.#settle(generation));
    for (const listener of this.#listeners) listener();
  }

  /** Whether a width change is going on: the window's shape and every terminal's grid wait for it to settle. */
  get moving(): boolean {
    return this.#moving;
  }

  /** Each step of a gesture, and its settle (`moving` false again). */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** A resize that is no gesture (no width changed, or the page is out of view), passed on as it comes. */
  onImmediate(listener: () => void): () => void {
    this.#immediate.add(listener);
    return () => void this.#immediate.delete(listener);
  }

  #settle(generation: number): void {
    if (generation !== this.#generation) return;
    this.#moving = false;
    for (const listener of this.#listeners) listener();
  }
}

let shared: WindowResize | null = null;

/** The page's window, watched from the first ask. */
export function windowResize(): WindowResize {
  if (shared !== null) return shared;
  const made = new WindowResize({
    width: () => window.innerWidth,
    hidden: () => document.visibilityState === "hidden",
    after: (ms, run) => void setTimeout(run, ms),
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
