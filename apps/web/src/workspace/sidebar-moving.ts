import { type HoldSignal, registerGridHoldSignal } from "../terminal/grid-hold.ts";

/**
 * Active sidebar geometry moves (wide slide, rail width transition, edge resize drag): terminals hold their grid and
 * PTY size while any source is moving, then refit once at the end (#3586).
 */
const activeSources = new Set<object>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function setSidebarMoving(source: object, moving: boolean): void {
  const before = activeSources.size > 0;
  if (moving) activeSources.add(source);
  else activeSources.delete(source);
  if (activeSources.size > 0 !== before) notify();
}

export const isSidebarMoving = (): boolean => activeSources.size > 0;

export function onSidebarMoving(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A sidebar slide, rail transition, or edge drag as a terminal grid hold (terminal/grid-hold.ts). */
export const SIDEBAR_MOVE: HoldSignal = {
  kind: "span",
  source: "sidebar",
  active: isSidebarMoving,
  subscribe: onSidebarMoving,
};

registerGridHoldSignal(SIDEBAR_MOVE);
