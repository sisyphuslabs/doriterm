import type { TerminalStream } from "@doriface/client";
import { Renderer } from "@wterm/dom";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { machineOf } from "../workspace/model.ts";
import { fitGrid, type HostSize } from "./host-size.ts";
import { ResizeVeilState } from "./resize-veil.tsx";

/** What a hold does to one terminal, apart from when it does it. */
export interface GridHoldParts {
  /** Keeps the grid's element at the box it has now, so wterm fits no new grid; its pane clips what does not fit. */
  readonly pin: () => void;
  /** Gives the element its pane's box again: wterm's own resize observer fits the grid to it, once. */
  readonly unpin: () => void;
  readonly hold: () => void;
  readonly release: () => void;
  readonly frame: (run: () => void) => void;
}

/**
 * One terminal through a move of its box (#3459, Rex's "hold the grid while it moves, settle once"): the host hears
 * nothing while the box moves, so the program draws no half-reflowed frames, and the frame after next once the move ends
 * sends it the one size the grid settled on, or nothing when the move ended where it began. Through a move the terminal
 * follows (a local terminal's live resize) the grid stays free: wterm refits it to the box every frame, so the screen
 * keeps up with the box while the program waits. Any other move pins the grid at its box too: once it ends, the element
 * takes its new box in the next frame and wterm refits the grid there, once.
 *
 * Each source of a move (a divider drag, a window resize) starts and ends on its own: the grid stays pinned while a
 * source that pins it moves, and the host stays held while any moves, so one that ends while another goes on settles
 * nothing. Every start is a generation, and a settle runs only while no move has started since (no pinning one, for the
 * unpin), so a second divider drag that starts before the first has settled (a double-click, a quick grab again) keeps
 * the hold, and only its own end settles.
 */
export class GridHold {
  readonly #parts: GridHoldParts;
  /** The sources moving now, each with whether the grid follows its box through it. */
  readonly #moving = new Map<object, boolean>();
  #generation = 0;
  #pinGeneration = 0;
  #pinned = false;
  #held = false;

  constructor(parts: GridHoldParts) {
    this.#parts = parts;
  }

  /** `follows`: the grid follows its box through this move and only the host waits; otherwise the grid keeps its size too. */
  start(source: object, follows = false): void {
    this.#moving.set(source, follows);
    this.#generation += 1;
    if (!this.#held) {
      this.#held = true;
      this.#parts.hold();
    }
    if (follows) return;
    this.#pinGeneration += 1;
    if (!this.#pinned) {
      this.#pinned = true;
      this.#parts.pin();
    }
  }

  end(source: object): void {
    if (!this.#moving.delete(source) || this.#pinning()) return;
    const generation = this.#generation;
    const pinGeneration = this.#pinGeneration;
    const settles = this.#moving.size === 0;
    this.#parts.frame(() => {
      if (pinGeneration === this.#pinGeneration) this.#unpin();
      if (!settles) return;
      this.#parts.frame(() => {
        if (generation === this.#generation) this.#release();
      });
    });
  }

  /** The terminal goes while a hold is on: what the hold changed goes back now, and no settle that was due runs. */
  dispose(): void {
    this.#moving.clear();
    this.#generation += 1;
    this.#pinGeneration += 1;
    this.#unpin();
    this.#release();
  }

  /** Whether a move still going on pins the grid. */
  #pinning(): boolean {
    for (const follows of this.#moving.values()) if (!follows) return true;
    return false;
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

/** The inline properties a pin sets: limits, which useHeldGrid (use-held-grid.ts) never writes, so neither undoes the other. */
const PINNED = ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const;

/** Pins read in this task whose writes wait for every other pin's reads (afterPinReads). */
const pinWrites: (() => void)[] = [];

/**
 * Runs `write` once every pin a move starts in this task has read its terminal's box and background: one read after
 * another terminal's pin was written would style and lay out the page again, once for each terminal the move holds.
 * The writes run together at the end of the task, before the frame lays out or reports any box.
 */
function afterPinReads(write: () => void): void {
  if (pinWrites.push(write) > 1) return;
  queueMicrotask(() => {
    for (const run of pinWrites.splice(0)) run();
  });
}

/** What moves a terminal's box: a move with a start and an end, on while `active()` (a divider drag, pane-resizing.ts). */
export interface HoldSignal {
  readonly kind: "span";
  /**
   * A local terminal's grid follows its box through this move, every frame, and only its program waits for the size it
   * settles on (live resize). False pins every grid, as a window resize does until the shell its width brings has settled.
   */
  readonly live: boolean;
  readonly active: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * Whether a terminal runs on the computer showing it: the page reaches its core over the loopback link (`remote` is
 * answersFromAnotherMachine's false) and its address names no added machine, whose terminals come over the mesh. Only
 * such a terminal follows a live move: a networked one's grid waits for its host's round trip, under the veil.
 */
export const localTerminal = (remote: boolean | undefined, address: string): boolean =>
  remote === false && machineOf(address) === undefined;

const sharedHoldSignals = new Set<HoldSignal>();
const sharedSignalListeners = new Set<(signal: HoldSignal, added: boolean) => void>();

/**
 * Registers a shell-level hold signal (such as sidebar slide/resize) that every mounted and future `useGridHold`
 * subscribes to automatically alongside its caller-supplied `signals`, without modifying `TerminalView` (#3586).
 */
export function registerGridHoldSignal(signal: HoldSignal): () => void {
  if (sharedHoldSignals.has(signal)) return () => {};
  sharedHoldSignals.add(signal);
  for (const listener of sharedSignalListeners) listener(signal, true);
  return () => {
    if (!sharedHoldSignals.delete(signal)) return;
    for (const listener of sharedSignalListeners) listener(signal, false);
  };
}

/** Snapshot of currently registered shared hold signals (for tests). */
export const registeredGridHoldSignals = (): ReadonlySet<HoldSignal> => sharedHoldSignals;

/** What a terminal's view gives its grid hold. */
export interface GridHoldView {
  /** The box that clips a pinned grid. */
  readonly pane: RefObject<HTMLDivElement | null>;
  readonly host: HostSize;
  readonly stream: RefObject<TerminalStream | null>;
  /** The moves of this view's box, besides the shared ones (registerGridHoldSignal). */
  readonly signals: readonly HoldSignal[];
  /** The terminal runs on this computer (localTerminal), read as each move starts. */
  readonly local: boolean;
}

/**
 * Holds this terminal's host size while any of its moves goes on, and its grid too unless the terminal follows the move
 * (`live` on a local terminal that draws at its own box), and settles them once when every move is over: one hold per
 * terminal, however many kinds of move drive it. A networked terminal's held grid shows the veil this returns. Through
 * the hold wterm draws what is in view (WTerm.liveResize) and the release asks for the rest. The hold also keeps the
 * shared WebGL target's size (Renderer.holdGpuTarget), so neither a grid that follows the move nor the
 * redraw that settles it grows the target again from an idle trim. Starting a hold reads the box the element's resize
 * observer last saw (only a terminal that mounts during a move, before its first observation, measures itself), and
 * every terminal's pin makes its reads before any pin is written (afterPinReads), so a move styles and lays out the page
 * once however many terminals it holds.
 */
export function useGridHold(wt: WTerm | null, view: GridHoldView): ResizeVeilState {
  const { pane, host, stream, signals, local } = view;
  const [veil] = useState(() => new ResizeVeilState());
  const localNow = useRef(local);
  localNow.current = local;
  useEffect(() => {
    const clip = pane.current;
    if (wt === null || clip === null) return undefined;
    const element = wt.element;
    let seen: { readonly width: number; readonly height: number } | null = null;
    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];
      if (size !== undefined) seen = { width: size.inlineSize, height: size.blockSize };
    });
    observer.observe(element);
    /** Whether the observer above has reported the box the element has now: a pixel's difference is a box it has not. */
    const observed = (): boolean =>
      seen !== null &&
      Math.abs(element.offsetWidth - seen.width) < 1 &&
      Math.abs(element.offsetHeight - seen.height) < 1;
    let restore: (() => void) | null = null;
    /** A pin read in this task, whose write waits for the other terminals' reads; an unpin before it cancels it. */
    let pinning = false;
    let releaseTarget: (() => void) | null = null;
    const hold = new GridHold({
      pin: () => {
        const { width, height } = seen ?? element.getBoundingClientRect();
        // A terminal in a tab that is not shown has no box to keep.
        if (width <= 0 || height <= 0) return;
        const painted = getComputedStyle(element).backgroundColor;
        pinning = true;
        afterPinReads(() => {
          if (!pinning) return;
          pinning = false;
          const { style } = element;
          const from = PINNED.map((property) => style[property]);
          const overflow = clip.style.overflow;
          const backgroundColor = clip.style.backgroundColor;
          Object.assign(style, {
            minWidth: `${width}px`,
            maxWidth: `${width}px`,
            minHeight: `${height}px`,
            maxHeight: `${height}px`,
          });
          clip.style.overflow = "hidden";
          if (painted !== "" && painted !== "rgba(0, 0, 0, 0)" && painted !== "transparent") {
            clip.style.backgroundColor = painted;
          }
          restore = () => {
            for (const [index, property] of PINNED.entries()) style[property] = from[index] ?? "";
            clip.style.overflow = overflow;
            clip.style.backgroundColor = backgroundColor;
          };
        });
        // A networked terminal's grid waits for its host's round trip: the veil says it is resizing once that shows.
        if (!localNow.current) veil.held(true);
      },
      unpin: () => {
        pinning = false;
        restore?.();
        restore = null;
      },
      hold: () => {
        host.hold("move");
        releaseTarget = Renderer.holdGpuTarget();
        wt.liveResize = true;
      },
      release: () => {
        releaseTarget?.();
        releaseTarget = null;
        wt.liveResize = false;
        // The frame that unpinned the grid reported its box, and wterm refitted the grid to it, before this frame. Where
        // frames run as timers (a test's paused clock), this one can come first: the grid then fits the box it has now,
        // so the host hears the one size the move settled on, not the one a followed move left before a pin overtook it.
        if (!observed()) fitGrid(wt);
        host.release(stream.current, "move");
        veil.held(false);
      },
      frame: (run) => void requestAnimationFrame(run),
    });
    // A view drawing another viewer's pty grid (host-size.ts) has no grid of its own box to follow: it stays pinned.
    const follows = (signal: HoldSignal): boolean => signal.live && localNow.current && !host.followingPty;
    const stops = new Map<HoldSignal, () => void>();
    const attach = (signal: HoldSignal): void => {
      if (stops.has(signal)) return;
      if (signal.active()) hold.start(signal, follows(signal));
      stops.set(
        signal,
        signal.subscribe(() => (signal.active() ? hold.start(signal, follows(signal)) : hold.end(signal))),
      );
    };
    const detach = (signal: HoldSignal): void => {
      const stop = stops.get(signal);
      if (stop === undefined) return;
      stops.delete(signal);
      stop();
      hold.end(signal);
    };
    for (const signal of signals) attach(signal);
    for (const signal of sharedHoldSignals) attach(signal);
    const onRegistry = (signal: HoldSignal, added: boolean): void => {
      if (added) attach(signal);
      else if (!signals.includes(signal)) detach(signal);
    };
    sharedSignalListeners.add(onRegistry);
    return () => {
      sharedSignalListeners.delete(onRegistry);
      for (const stop of stops.values()) stop();
      stops.clear();
      observer.disconnect();
      hold.dispose();
    };
  }, [wt, pane, host, stream, signals, veil]);
  return veil;
}
