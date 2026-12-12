import type { WTerm } from "@wterm/react";
import type { CursorKind } from "./cursor-blink.ts";
import { wideGlyphScaler } from "./face-scales.ts";

/** Where the blinking cursor sits and what it draws, in the terminal element's own scrolled box. */
export interface CursorSpot {
  /** The cell, in the live screen's rows and columns. */
  readonly row: number;
  readonly col: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** The glyph under the cursor, which a block draws in the app background; a space for an empty cell. */
  readonly text: string;
  readonly wide: boolean;
}

/**
 * Where the live screen's first row sits in the terminal's own scrolled content, and the cell size it was measured at.
 * A scroll moves none of it, so it is measured only when the row element, the history above it, the cell width or the
 * terminal's or the grid's box changes,
 * as wterm places its input field: placing the cursor costs no layout, during a touch scroll least of all (#3180).
 */
interface Origin {
  readonly row: Element;
  readonly drawnRows: number;
  /** Lines of history above the live screen: output that scrolls pushes the same row element further down. */
  readonly history: number;
  readonly cell: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
}

/** The cell width wterm writes on the terminal's own style (`--term-cell-width`), read without a style flush. */
const cellWidth = (element: HTMLElement): number =>
  Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));

const SCREEN_ROW = ".term-row:not(.term-scrollback-row)";

/** The origin for the terminal as it is, reusing `known` when nothing it was measured from changed. */
function originOf(element: HTMLElement, history: number, known: Origin | null): Origin | null {
  const row = element.querySelector(SCREEN_ROW);
  const cell = cellWidth(element);
  if (row === null || !(cell > 0)) return null;
  if (known?.row === row && known.history === history && known.cell === cell) return known;
  const host = element.getBoundingClientRect();
  const first = row.getBoundingClientRect();
  if (!(first.height > 0)) return null;
  return {
    row,
    drawnRows: known?.row === row ? known.drawnRows : element.querySelectorAll(SCREEN_ROW).length,
    history,
    cell,
    height: first.height,
    left: first.left - host.left - element.clientLeft + element.scrollLeft,
    top: first.top - host.top - element.clientTop + element.scrollTop,
  };
}

/** The live cursor's cell placed from `origin`, or null when the core shows none. */
function cursorSpot(view: WTerm, origin: Origin): CursorSpot | null {
  const bridge = view.bridge;
  if (bridge === null) return null;
  const cursor = bridge.getCursor();
  // A resize can grow the core before the renderer replaces its rows. A layer on a not-yet-drawn row would
  // extend the scroll area past the painted grid, pulling a pinned pane off its end until the next draw.
  if (!cursor.visible || cursor.row >= origin.drawnRows) return null;
  const col = Math.min(cursor.col, bridge.getCols() - 1);
  const under = bridge.getCell(cursor.row, col);
  const wide = under.width === 2;
  const text = under.chars ?? (under.char > 0x20 ? String.fromCodePoint(under.char) : " ");
  return {
    row: cursor.row,
    col,
    left: origin.left + col * origin.cell,
    top: origin.top + cursor.row * origin.height,
    width: (wide ? 2 : 1) * origin.cell,
    height: origin.height,
    text,
    wide,
  };
}

/** How long each phase of a blinking cursor lasts: on for half a second, off for half a second, as wterm's CSS did. */
export const BLINK_PHASE_MS = 500;

/**
 * The blink: on for a phase, off for a phase, forever. A Web Animation, not a CSS one: React listens for
 * `animationiteration` at its root, and a CSS animation with such a listener on the page is stepped on the main thread
 * (a style recalculation at every step, measured: 20 in 4 s), while this one runs on the compositor alone.
 */
export const BLINK_ANIMATION = "doriface-cursor-blink";
const BLINK: KeyframeAnimationOptions = {
  id: BLINK_ANIMATION,
  duration: 2 * BLINK_PHASE_MS,
  iterations: Number.POSITIVE_INFINITY,
  easing: "steps(2, jump-none)",
};

/**
 * The blinking cursor as one element of its own over the grid (#3459 S4): the cursor's drawing for its kind
 * (`.term-cursor-blink`, styles.css), faded out and back in by an opacity animation the compositor runs, so an idle
 * terminal's blink costs the main thread nothing: no timer, no style recalculation, no paint, no WebGL frame. The grid
 * draws the cell under it as it is (`data-cursor-blinking`; WebGL through `cursor-hidden`). It is placed again only
 * when the terminal draws (a DOM mutation of the grid or a WebGL frame, its DECSCUSR shape included) or resizes; it
 * sits in the scrolled content's own coordinates, so a scroll moves it with the rows and runs nothing. A move to another
 * cell, a new glyph or a new kind starts the animation over, so a cursor that has just moved shows on at once, as
 * wterm's own blink did; a resize and a bar becoming an underline (one line animation in wterm's CSS) keep its phase.
 */
export class CursorOverlay {
  readonly #view: WTerm;
  readonly #layer: HTMLElement;
  readonly #grid: HTMLElement;
  readonly #drawn = new MutationObserver(() => this.place());
  // A new box can move the rows: the origin is measured again. The grid's box is the content's: history cleared or
  // written inside a synchronized update shrinks or grows it before any row is drawn, and a layer left on its old row
  // would hold the scroll height up (a following view then reads as scrolled away).
  readonly #resized = new ResizeObserver(() => {
    this.#origin = null;
    this.place();
  });
  #origin: Origin | null = null;
  // A hidden page runs no blink: Chromium stops a hidden tab's animations itself, and this stops it wherever the page
  // is only told it is hidden. Coming back starts it on, as a cursor just shown is.
  readonly #onVisibility = (): void => {
    const hidden = this.#view.element.ownerDocument.visibilityState === "hidden";
    for (const animation of this.#layer.getAnimations()) {
      if (hidden) animation.pause();
      else {
        animation.currentTime = 0;
        animation.play();
      }
    }
  };
  #stopGpu: (() => void) | null = null;
  #kind: CursorKind | null = null;
  /** What the layer draws now: where it is and in which shape, and the cell it is on (whose change restarts it). */
  #placed = "";
  #cell = "";

  constructor(view: WTerm) {
    this.#view = view;
    const element = view.element;
    this.#grid = element.querySelector<HTMLElement>(".term-grid") ?? element;
    this.#layer = element.ownerDocument.createElement("span");
    this.#layer.className = "term-cursor-blink";
    this.#layer.setAttribute("aria-hidden", "true");
  }

  /** Draws the blinking cursor of `kind`, from its first on phase; null takes it away. */
  show(kind: CursorKind | null): void {
    if (kind === this.#kind) return;
    const was = this.#kind;
    this.#kind = kind;
    const element = this.#view.element;
    if (kind === null) {
      this.#watch(false);
      this.#detach();
      delete element.dataset["cursorBlinking"];
      return;
    }
    this.#layer.dataset["kind"] = kind;
    element.dataset["cursorBlinking"] = "";
    if (was === null) this.#watch(true);
    this.place();
    this.#restart();
  }

  /** Puts the layer on the cursor's cell as the terminal draws it now; a cursor on another cell shows on at once. */
  place(): void {
    if (this.#kind === null) return;
    const element = this.#view.element;
    this.#origin = originOf(element, this.#view.bridge?.getScrollbackCount() ?? 0, this.#origin);
    const spot = this.#origin === null ? null : cursorSpot(this.#view, this.#origin);
    if (spot === null) return this.#detach();
    const shape = this.#grid.dataset["cursorShape"] ?? "block";
    const key = JSON.stringify([spot, shape]);
    if (key === this.#placed && this.#layer.parentElement === element) return;
    const cell = JSON.stringify([spot.row, spot.col, spot.text]);
    const moved = this.#cell !== "" && cell !== this.#cell;
    this.#placed = key;
    this.#cell = cell;
    const style = this.#layer.style;
    // left and top, not a transform: a transform moves the box without laying it out again, so the scroll area kept the
    // old place's extent (a shrunk history left thousands of pixels of blank room, and a following view fell off it).
    style.left = `${spot.left}px`;
    style.top = `${spot.top}px`;
    style.width = `${spot.width}px`;
    style.height = `${spot.height}px`;
    style.lineHeight = `${spot.height}px`;
    const factor = spot.wide ? (wideGlyphScaler(element)?.(spot.text) ?? 1) : 1;
    style.fontSize = factor === 1 ? "" : `${factor}em`;
    this.#layer.dataset["shape"] = shape;
    this.#layer.textContent = spot.text;
    if (this.#layer.parentElement !== element) {
      element.appendChild(this.#layer);
      this.#layer.animate([{ opacity: 1 }, { opacity: 0 }], BLINK);
      this.#onVisibility();
    }
    if (moved) this.#restart();
  }

  /**
   * Takes the layer off the page with its animation: one left running on an element off the page (a terminal that does
   * not blink, or whose cursor the program hid) would be stepped on the main thread every frame, for nothing.
   */
  #detach(): void {
    for (const animation of this.#layer.getAnimations()) animation.cancel();
    this.#layer.remove();
    this.#placed = "";
    this.#cell = "";
  }

  /** Starts the blink over from its on phase. */
  #restart(): void {
    for (const animation of this.#layer.getAnimations()) animation.currentTime = 0;
  }

  #watch(on: boolean): void {
    const element = this.#view.element;
    if (on) {
      // The layer sits outside the grid, so placing it does not wake these.
      this.#drawn.observe(this.#grid, {
        childList: true,
        subtree: true,
        characterData: true,
        // A DECSCUSR changes only these: a bar becoming an underline rebuilds no row (wterm's renderer).
        attributes: true,
        attributeFilter: ["data-cursor-shape"],
      });
      this.#stopGpu = this.#view.onGpuDrawn(() => this.place());
      this.#resized.observe(element);
      this.#resized.observe(this.#grid);
      element.ownerDocument.addEventListener("visibilitychange", this.#onVisibility);
      return;
    }
    this.#drawn.disconnect();
    this.#stopGpu?.();
    this.#stopGpu = null;
    this.#resized.disconnect();
    element.ownerDocument.removeEventListener("visibilitychange", this.#onVisibility);
    this.#origin = null;
  }
}
