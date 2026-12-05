import { MOTION, type MotionTiming } from "@doriface/ui";
import type { HoldSignal } from "../terminal/grid-hold.ts";

/**
 * DESIGN.md section 6: splits, closes, zooms and pane moves animate on every pointer: on touch over 240 ms on
 * `--ease-standard`, on desktop over 200 ms on `--ease-layout` (#3459 U2; desktop snapped before, as herdr-app does).
 */
export function layoutMotion(matches: (query: string) => boolean): MotionTiming {
  return matches("(pointer: coarse)") ? MOTION.split : MOTION.layout;
}

let playing = 0;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of listeners) listener();
};

/**
 * A pane's layout move is playing until `move` ends: every terminal keeps its grid until no move plays any more, then
 * settles once (grid-hold.ts). A move a newer one retargets ends a microtask after the newer one began, so a retarget
 * never lets the grids go between the two.
 */
export function layoutMoveStarted(move: Animation): void {
  playing += 1;
  if (playing === 1) tell();
  const ended = (): void => {
    playing -= 1;
    if (playing === 0) tell();
  };
  move.finished.then(ended, ended);
}

/** The panes' layout moves as a terminal's grid hold (terminal/grid-hold.ts): the grid and the host size wait for their end. */
export const LAYOUT_MOVE: HoldSignal = {
  kind: "span",
  active: () => playing > 0,
  subscribe: (listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
