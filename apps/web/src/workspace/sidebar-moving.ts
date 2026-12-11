import { type HoldSignal, registerGridHoldSignal } from "../terminal/grid-hold.ts";

/**
 * Active sidebar geometry moves (wide slide, rail width transition, edge resize drag): terminals hold their PTY size while
 * any source is moving and send it once at the end (#3586). Through a rail transition or an edge drag a local terminal's
 * grid follows the move live; through the slide every grid holds and refits once it settles, as any other terminal's
 * grid does through every move.
 */
const activeSources = new Set<object>();
const listeners = new Set<() => void>();
const SLIDE = {};

const sliding = (): boolean => activeSources.has(SLIDE);
const moving = (): boolean => activeSources.size > (sliding() ? 1 : 0);

function notify(): void {
  for (const listener of listeners) listener();
}

export function setSidebarMoving(source: object, on: boolean): void {
  const before = { moving: moving(), sliding: sliding() };
  if (on) activeSources.add(source);
  else activeSources.delete(source);
  if (moving() !== before.moving || sliding() !== before.sliding) notify();
}

/** The sidebar's slide (use-sidebar-slide.ts) starts or settles. */
export const setSidebarSliding = (on: boolean): void => setSidebarMoving(SLIDE, on);

export const isSidebarMoving = (): boolean => activeSources.size > 0;

export function onSidebarMoving(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A rail transition or an edge drag as a terminal grid hold (terminal/grid-hold.ts): a local grid follows it. */
export const SIDEBAR_MOVE: HoldSignal = {
  kind: "span",
  live: true,
  active: moving,
  subscribe: onSidebarMoving,
};

/** The sidebar's slide as a terminal grid hold: every grid keeps its size until the slide settles, then refits once. */
export const SIDEBAR_SLIDE: HoldSignal = { kind: "span", live: false, active: sliding, subscribe: onSidebarMoving };

registerGridHoldSignal(SIDEBAR_MOVE);
registerGridHoldSignal(SIDEBAR_SLIDE);
