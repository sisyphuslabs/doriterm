import { type HoldSignal, registerGridHoldSignal } from "../terminal/grid-hold.ts";

/**
 * Active sidebar geometry moves (wide slide, rail width transition, edge resize drag): terminals hold their PTY size while
 * any source is moving and send it once at the end (#3586). Through the edge drag a local terminal's grid follows the
 * move live (#3741); through the slide and the rail transition every grid holds and refits once they settle, as a
 * networked terminal's grid does through every move.
 */
const activeSources = new Set<object>();
let dragging = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** The slide (use-sidebar-slide.ts) or the rail transition (sidebar.tsx) starts or settles. */
export function setSidebarMoving(source: object, moving: boolean): void {
  const before = activeSources.size > 0;
  if (moving) activeSources.add(source);
  else activeSources.delete(source);
  if (activeSources.size > 0 !== before) notify();
}

/** The sidebar's edge is dragged (sidebar-edge.tsx), or let go. */
export function setSidebarDragging(on: boolean): void {
  if (dragging === on) return;
  dragging = on;
  notify();
}

const held = (): boolean => activeSources.size > 0;

export const isSidebarMoving = (): boolean => held() || dragging;

export function onSidebarMoving(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A sidebar slide or rail transition as a terminal grid hold (terminal/grid-hold.ts): every grid keeps its size. */
export const SIDEBAR_MOVE: HoldSignal = { kind: "span", live: false, active: held, subscribe: onSidebarMoving };

/** The sidebar's edge drag as a terminal grid hold: a local grid follows it, the host hears one size at its end. */
export const SIDEBAR_DRAG: HoldSignal = {
  kind: "span",
  live: true,
  active: () => dragging,
  subscribe: onSidebarMoving,
};

registerGridHoldSignal(SIDEBAR_MOVE);
registerGridHoldSignal(SIDEBAR_DRAG);
