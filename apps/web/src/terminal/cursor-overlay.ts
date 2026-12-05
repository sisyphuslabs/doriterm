import type { WTerm } from "@wterm/react";
import type { CursorKind } from "./cursor-blink.ts";
import { wideGlyphScaler } from "./face-scales.ts";

/** Where the blinking cursor sits and what it draws, in the terminal element's own scrolled box. */
export interface CursorSpot {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** The glyph under the cursor, which a block draws in the app background; a space for an empty cell. */
  readonly text: string;
  readonly wide: boolean;
}

/** The live cursor's cell, or null when the core shows none. */
export function cursorSpot(view: WTerm): CursorSpot | null {
  const element = view.element;
  const bridge = view.bridge;
  const first = element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
  if (bridge === null || first === null || !(cell > 0)) return null;
  const cursor = bridge.getCursor();
  if (!cursor.visible) return null;
  const col = Math.min(cursor.col, bridge.getCols() - 1);
  const under = bridge.getCell(cursor.row, col);
  const wide = under.width === 2;
  const text = under.chars ?? (under.char > 0x20 ? String.fromCodePoint(under.char) : " ");
  const host = element.getBoundingClientRect();
  const origin = first.getBoundingClientRect();
  return {
    left: origin.left - host.left - element.clientLeft + element.scrollLeft + col * cell,
    top: origin.top - host.top - element.clientTop + element.scrollTop + cursor.row * origin.height,
    width: (wide ? 2 : 1) * cell,
    height: origin.height,
    text,
    wide,
  };
}

/**
 * The blinking cursor as one element of its own over the grid (#3459 S4): the cursor's drawing for its kind, faded out
 * and back in by a CSS opacity animation (`.term-cursor-blink`, styles.css) that the compositor runs, so an idle
 * terminal's blink costs the main thread nothing: no timer, no style recalculation, no paint, no WebGL frame. The grid
 * draws the cell under it as it is (`data-cursor-blinking`; WebGL through `cursor-hidden`). It is placed again only
 * when the terminal draws (a DOM mutation of the grid or a WebGL frame), resizes or scrolls; a move, a new glyph or a
 * new kind starts the animation over, so a cursor that has just moved shows on at once, as wterm's own blink did.
 */
export class CursorOverlay {
  readonly #view: WTerm;
  readonly #layer: HTMLElement;
  readonly #grid: HTMLElement;
  readonly #drawn = new MutationObserver(() => this.place());
  readonly #resized = new ResizeObserver(() => this.place());
  readonly #onScroll = (): void => this.place();
  #stopGpu: (() => void) | null = null;
  #kind: CursorKind | null = null;
  #placed = "";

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
      this.#layer.remove();
      this.#placed = "";
      delete element.dataset["cursorBlinking"];
      return;
    }
    this.#layer.dataset["kind"] = kind;
    element.dataset["cursorBlinking"] = "";
    if (was === null) this.#watch(true);
    this.place();
    this.#restart();
  }

  /** Puts the layer on the cursor's cell as the terminal draws it now; a moved cursor shows on at once. */
  place(): void {
    if (this.#kind === null) return;
    const element = this.#view.element;
    const spot = cursorSpot(this.#view);
    if (spot === null) {
      this.#layer.remove();
      this.#placed = "";
      return;
    }
    const shape = this.#grid.dataset["cursorShape"] ?? "block";
    const key = JSON.stringify([spot, shape]);
    if (key === this.#placed && this.#layer.parentElement === element) return;
    const moved = this.#placed !== "";
    this.#placed = key;
    const style = this.#layer.style;
    style.transform = `translate(${spot.left}px, ${spot.top}px)`;
    style.width = `${spot.width}px`;
    style.height = `${spot.height}px`;
    style.lineHeight = `${spot.height}px`;
    const factor = spot.wide ? (wideGlyphScaler(element)?.(spot.text) ?? 1) : 1;
    style.fontSize = factor === 1 ? "" : `${factor}em`;
    this.#layer.dataset["shape"] = shape;
    this.#layer.textContent = spot.text;
    if (this.#layer.parentElement !== element) element.appendChild(this.#layer);
    if (moved) this.#restart();
  }

  /** Starts the blink over from its on phase. */
  #restart(): void {
    for (const animation of this.#layer.getAnimations()) animation.currentTime = 0;
  }

  #watch(on: boolean): void {
    const element = this.#view.element;
    if (on) {
      // The layer sits outside the grid, so placing it does not wake these.
      this.#drawn.observe(this.#grid, { childList: true, subtree: true, characterData: true });
      this.#stopGpu = this.#view.onGpuDrawn(() => this.place());
      this.#resized.observe(element);
      element.addEventListener("scroll", this.#onScroll, { passive: true });
      return;
    }
    this.#drawn.disconnect();
    this.#stopGpu?.();
    this.#stopGpu = null;
    this.#resized.disconnect();
    element.removeEventListener("scroll", this.#onScroll);
  }
}
