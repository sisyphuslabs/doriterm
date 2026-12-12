import { useSyncExternalStore } from "react";
import type { HoldSignal } from "../terminal/grid-hold.ts";

/**
 * Whether a pane divider is being dragged (#3395). Panes whose work does not scale with a frame (a browser pane's
 * native view, a PDF's page rasters) hold it while this is true and do it once, at the final size, when it turns false.
 */
let resizing = false;
const listeners = new Set<() => void>();

export function setPaneResizing(on: boolean): void {
  if (resizing === on) return;
  resizing = on;
  for (const listener of listeners) listener();
}

export const isPaneResizing = (): boolean => resizing;

export function onPaneResizing(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const usePaneResizing = (): boolean => useSyncExternalStore(onPaneResizing, isPaneResizing);

/**
 * A divider drag as a terminal's grid hold (terminal/grid-hold.ts): the host size waits for its end, and so does the grid
 * of a terminal that does not follow it live (#3741).
 */
export const DIVIDER_DRAG: HoldSignal = { kind: "span", live: true, active: isPaneResizing, subscribe: onPaneResizing };
