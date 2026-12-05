import type { WTerm } from "@wterm/react";
import { CursorOverlay } from "./cursor-overlay.ts";
import { type FrameTimer, nextFrame } from "./output-pacer.ts";

/** How long each phase of a blinking cursor lasts: on for half a second, off for half a second, as wterm's CSS did. */
export const BLINK_PHASE_MS = 500;

/** What decides whether a terminal's cursor blinks right now. */
export interface BlinkState {
  /** The terminal has focus (wterm's `.focused`, or `:active` while a press on it lasts). */
  readonly focused: boolean;
  /** Blinking was asked for by the config (wterm's `.cursor-blink`). */
  readonly blinkAsked: boolean;
  /** Steady was asked for by the config (wterm's `.cursor-steady`), which overrides a program's choice. */
  readonly steadyAsked: boolean;
  /** The program's cursor style blinks (the grid's `data-cursor-blink`, from DECSCUSR). */
  readonly programBlinks: boolean;
  /**
   * A composition or a prediction hides the cursor (the root's `data-preedit` or `data-predicting`), whose rule in
   * styles.css stopped wterm's animation; its removal started a fresh one.
   */
  readonly hidden: boolean;
}

/**
 * wterm's own rule for a blinking cursor (terminal.css), while nothing hides the cursor. A hidden window is not part of
 * it: the browser runs no animation there, so the blink costs nothing, and the cursor is as it was when the window shows.
 */
export function cursorBlinks(state: BlinkState): boolean {
  if (!state.focused || state.hidden) return false;
  return state.blinkAsked || (!state.steadyAsked && state.programBlinks);
}

/**
 * Which drawing the blinking cursor takes (styles.css): a block in the cursor colour with its glyph in the app
 * background, a bar's or an underline's line, or the config's block_hollow outline.
 */
export type CursorKind = "block" | "line" | "hollow";

/** The kind from the grid's `data-cursor-shape` and the root's `cursor-hollow`. */
export function cursorKind(shape: string | undefined, hollow: boolean): CursorKind {
  if (shape === "bar" || shape === "underline") return "line";
  return hollow ? "hollow" : "block";
}

export interface CursorState extends BlinkState {
  readonly kind: CursorKind;
}

/**
 * Whether a terminal's cursor blinks, and in which kind. The blink itself is a compositor animation (cursor-overlay.ts),
 * so nothing here runs on a clock: the state is taken again only when something it depends on changes, and on each
 * frame of a held press that could still make the cursor blink, until it does (a touch's `:active` comes after its
 * pointerdown, with no event). `show` draws the blinking cursor of a kind (null: not blinking); a new kind starts its
 * blink over from the on phase.
 */
export class CursorBlink {
  readonly #read: () => CursorState;
  readonly #show: (kind: CursorKind | null) => void;
  readonly #frame: FrameTimer;
  #kind: CursorKind | null = null;
  #held: (() => void) | null = null;
  /** A press is held: between {@link press} and {@link release}, a change of state can start the frames again. */
  #pressed = false;

  constructor(read: () => CursorState, show: (kind: CursorKind | null) => void, frame: FrameTimer = nextFrame) {
    this.#read = read;
    this.#show = show;
    this.#frame = frame;
  }

  get blinking(): boolean {
    return this.#kind !== null;
  }

  /** Takes the state again: starts or stops blinking, or starts the blink over in a new kind. */
  decide(): void {
    // During a held press that no frame follows, the change may be what lets the press make the cursor blink.
    if (this.#pressed && this.#held === null) this.#follow();
    else this.#settle(this.#read());
  }

  /**
   * A press began: the state is taken now and, while the press could still make the cursor blink, again on each frame
   * until it blinks or {@link release}.
   */
  press(): void {
    this.#held?.();
    this.#pressed = true;
    this.#follow();
  }

  /** The press ended: no more frames, and the state is taken once more. */
  release(): void {
    this.#held?.();
    this.#held = null;
    this.#pressed = false;
    this.decide();
  }

  /** Stops blinking and following a press. */
  stop(): void {
    this.#held?.();
    this.#held = null;
    this.#pressed = false;
    this.#draw(null);
  }

  #follow(): void {
    const state = this.#read();
    this.#settle(state);
    // A press can only bring `:active`: a cursor that would not blink even focused (steady, hidden) is not followed, so
    // a click or a drag in such a terminal costs this one read and no frame.
    const pending = !this.blinking && cursorBlinks({ ...state, focused: true });
    this.#held = pending ? this.#frame(() => this.#follow()) : null;
  }

  #settle(state: CursorState): void {
    this.#draw(cursorBlinks(state) ? state.kind : null);
  }

  #draw(kind: CursorKind | null): void {
    if (kind === this.#kind) return;
    this.#kind = kind;
    this.#show(kind);
  }
}

/**
 * Blinks the terminal's cursor on the compositor (cursor-overlay.ts) instead of flipping attributes on a timer, which
 * made Chromium recalculate style, paint and layerize twice a second (its cost grew with the panes on the page), and
 * instead of wterm's WebGL blink, which drew the whole grid twice a second, hidden windows included. Nothing runs while
 * the cursor sits still: the answer is taken again only when something it depends on changes (the root's classes, the
 * grid's shape and blink, a press on the terminal). Returns how to stop.
 */
export function blinkCursor(view: WTerm): () => void {
  const element = view.element;
  // wterm's constructor appends the grid before the element is handed out, and it lives as long as the terminal.
  const grid = element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) throw new Error("a wterm element has no .term-grid");
  const document = element.ownerDocument;
  const win = document.defaultView;
  const overlay = new CursorOverlay(view);
  const blink = new CursorBlink(
    // The browser's `:active` is the press, as wterm's CSS reads it: set inside a mouse's pointerdown, a touch's later
    // (so a held press is followed by frame), cleared by the release wherever it lands, and never stuck on a release
    // that went elsewhere.
    () => ({
      focused: element.classList.contains("focused") || element.matches(":active"),
      blinkAsked: element.classList.contains("cursor-blink"),
      steadyAsked: element.classList.contains("cursor-steady"),
      programBlinks: grid.dataset["cursorBlink"] === "true",
      // The hide rule's own selectors: the cursor is inside the grid, so data-predicting applies to it as data-preedit.
      hidden: element.hasAttribute("data-preedit") || element.hasAttribute("data-predicting"),
      kind: cursorKind(grid.dataset["cursorShape"], element.classList.contains("cursor-hollow")),
    }),
    (kind) => overlay.show(kind),
  );
  const decide = (): void => {
    blink.decide();
    // A WebGL frame draws its own cursor, which CSS cannot reach: wterm hides it for this class (#2810), and draws no
    // blink of its own for a hidden cursor. It is hidden under a composition, a prediction and the blinking layer.
    const hide = element.hasAttribute("data-preedit") || element.hasAttribute("data-predicting") || blink.blinking;
    if (element.classList.contains("cursor-hidden") !== hide) element.classList.toggle("cursor-hidden", hide);
  };
  const press = (): void => {
    blink.press();
    decide();
  };
  const release = (): void => {
    blink.release();
    decide();
  };

  // Never cursor-hidden alone: drawing the cursor must not wake this (it is set below, from what this decided).
  const settings = new MutationObserver(decide);
  settings.observe(element, { attributes: true, attributeFilter: ["class", "data-preedit", "data-predicting"] });
  settings.observe(grid, { attributes: true, attributeFilter: ["data-cursor-blink", "data-cursor-shape"] });
  // A press whose release never reaches the page (it opened a context menu, or the window lost focus under it) ends
  // here, so no held press is followed for longer than it lasts.
  win?.addEventListener("blur", release);
  element.addEventListener("pointerdown", press);
  element.addEventListener("contextmenu", release);
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);
  decide();
  return () => {
    settings.disconnect();
    win?.removeEventListener("blur", release);
    element.removeEventListener("pointerdown", press);
    element.removeEventListener("contextmenu", release);
    document.removeEventListener("pointerup", release);
    document.removeEventListener("pointercancel", release);
    blink.stop();
    element.classList.toggle(
      "cursor-hidden",
      element.hasAttribute("data-preedit") || element.hasAttribute("data-predicting"),
    );
  };
}
