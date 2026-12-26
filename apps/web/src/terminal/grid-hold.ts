import type { TerminalStream } from "@doriface/client";
import { Renderer } from "@wterm/dom";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect, useState } from "react";
import { machineOf } from "../workspace/model.ts";
import { fitGrid, type HostSize } from "./host-size.ts";
import { ResizeVeilState } from "./resize-veil-state.ts";

/** What a hold does to one terminal, apart from when it does it. */
export interface GridHoldParts {
  /** Keeps the grid's element at the box it has now, so wterm fits no new grid; its pane clips what does not fit. */
  readonly pin: () => void;
  /** Gives the element its pane's box again: wterm's own resize observer fits the grid to it, once. */
  readonly unpin: () => void;
  readonly hold: (live: boolean) => void;
  readonly release: () => void;
  readonly frame: (run: () => void) => void;
}

/**
 * Every move holds the host size. A local grid follows a divider or sidebar edge drag (#3741).
 * Slides, window resizes and networked views pin the grid too. When they overlap, the last pin
 * releases the grid on the next frame. The host waits another frame for the final fit.
 */
export class GridHold {
  readonly #parts: GridHoldParts;
  readonly #moving = new Set<object>();
  readonly #pins = new Set<object>();
  #generation = 0;
  #pinGeneration = 0;
  #pinned = false;
  #held = false;

  constructor(parts: GridHoldParts) {
    this.#parts = parts;
  }

  start(source: object, live = false): void {
    this.#moving.add(source);
    this.#generation += 1;
    if (!this.#held) {
      this.#held = true;
      this.#parts.hold(live);
    }
    if (live) return;
    this.#pins.add(source);
    this.#pinGeneration += 1;
    if (!this.#pinned) {
      this.#pinned = true;
      this.#parts.pin();
    }
  }

  end(source: object): void {
    if (!this.#moving.delete(source)) return;
    const unpin = this.#pins.delete(source) && this.#pins.size === 0;
    const release = this.#moving.size === 0;
    if (!unpin && !release) return;
    // A new live drag can supersede a host release without superseding the pending unpin.
    const pinGeneration = this.#pinGeneration;
    const generation = this.#generation;
    this.#parts.frame(() => {
      if (unpin && pinGeneration === this.#pinGeneration) this.#unpin();
      if (!release || generation !== this.#generation) return;
      this.#parts.frame(() => {
        if (generation === this.#generation) this.#release();
      });
    });
  }

  /** The terminal goes while a hold is on: what the hold changed goes back now, and no settle that was due runs. */
  dispose(): void {
    this.#moving.clear();
    this.#pins.clear();
    this.#pinGeneration += 1;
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
  /** Only direct manipulation of a local pane may refit its grid before release. */
  readonly live?: boolean;
  readonly active: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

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

/** A pane signal can also be shared. Subscribe once and keep it until both sources release it. */
function followGridSignals(hold: GridHold, signals: readonly HoldSignal[], local: () => boolean): () => void {
  const stops = new Map<HoldSignal, () => void>();
  const attach = (signal: HoldSignal): void => {
    if (stops.has(signal)) return;
    const update = (): void => {
      if (signal.active()) hold.start(signal, signal.live === true && local());
      else hold.end(signal);
    };
    update();
    stops.set(signal, signal.subscribe(update));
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
  };
}

/** Snapshot of currently registered shared hold signals (for tests). */
export const registeredGridHoldSignals = (): ReadonlySet<HoldSignal> => sharedHoldSignals;

/**
 * Whether a terminal runs on the computer showing it: the page reaches its core over the loopback link (`remote` is
 * answersFromAnotherMachine's false) and its address names no added machine, whose terminals come over the mesh. A
 * networked one's held grid waits for its host's round trip, under the veil.
 */
export const localTerminal = (remote: boolean | undefined, address: string): boolean =>
  remote === false && machineOf(address) === undefined;

/**
 * Holds this terminal's grid and its host size while any of `signals` moves its box, and settles them once when every
 * move is over: one hold per terminal, however many kinds of move drive it. A `networked` terminal's held grid shows the
 * veil this returns once the hold has lasted VEIL_TIMING (resize-veil-state.ts). The hold also keeps the shared WebGL
 * target's size (Renderer.holdGpuTarget), so the redraw that settles the move does not grow it again from an idle trim.
 * Starting a hold reads the box the element's resize observer last saw (only a terminal that mounts during a move,
 * before its first observation, measures itself), and every terminal's pin makes its reads before any pin is written
 * (afterPinReads), so a move styles and lays out the page once however many terminals it holds.
 */
export function useGridHold(
  wt: WTerm | null,
  pane: RefObject<HTMLDivElement | null>,
  host: HostSize,
  stream: RefObject<TerminalStream | null>,
  signals: readonly HoldSignal[],
  networked = false,
): ResizeVeilState {
  const [veil] = useState(() => new ResizeVeilState());
  useEffect(() => {
    const clip = pane.current;
    if (wt === null || clip === null) return undefined;
    const element = wt.element;
    let seen: { readonly width: number; readonly height: number } | null = null;
    let awaitingFit = false;
    const observer = new ResizeObserver(([entry]) => {
      awaitingFit = false;
      const size = entry?.borderBoxSize[0];
      if (size !== undefined) seen = { width: size.inlineSize, height: size.blockSize };
    });
    observer.observe(element);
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
        if (networked) veil.held(true);
      },
      unpin: () => {
        pinning = false;
        if (restore) awaitingFit = true;
        restore?.();
        restore = null;
      },
      hold: (live) => {
        host.hold("move");
        releaseTarget = Renderer.holdGpuTarget(live ? element : undefined);
      },
      release: () => {
        releaseTarget?.();
        releaseTarget = null;
        // A frame can run before ResizeObserver delivers the unpinned box. Fit while the host
        // is still held so a live drag's intermediate size cannot escape ahead of the final one.
        if (awaitingFit && element.isConnected) fitGrid(wt);
        awaitingFit = false;
        host.release(stream.current, "move");
        veil.held(false);
      },
      frame: (run) => void requestAnimationFrame(run),
    });
    const stopFollowing = followGridSignals(hold, signals, () => !networked && !host.followingPty);
    return () => {
      stopFollowing();
      observer.disconnect();
      hold.dispose();
    };
  }, [wt, pane, host, stream, signals, networked, veil]);
  return veil;
}
