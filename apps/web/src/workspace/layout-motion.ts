import { MOTION, type MotionTiming } from "@doriface/ui";
import type { PointerKind } from "../layout/pointer-kind.ts";
import type { HoldSignal } from "../terminal/grid-hold.ts";

/**
 * DESIGN.md section 6: splits, closes, zooms and pane moves animate on every pointer: on touch over 240 ms on
 * `--ease-standard`, on desktop over 200 ms on `--ease-layout` (#3459 U2; desktop snapped before, as herdr-app does).
 * Touch is the input that asked, not the device (#3459 P1): a finger on a touchscreen laptop uses touch timing, a
 * trackpad or mouse on an iPad uses desktop layout timing. Before any pointer event (a key from a hardware keyboard),
 * the primary pointer decides.
 */
export function layoutMotion(pointer: PointerKind | null, matches: (query: string) => boolean): MotionTiming {
  const touch = pointer === null ? matches("(pointer: coarse)") : pointer === "touch";
  return touch ? MOTION.split : MOTION.layout;
}

let playing = 0;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of listeners) listener();
};

/**
 * A pane's layout move is playing until `move` ends: every terminal keeps its host size, and every terminal that does not
 * follow the move live its grid, until no move plays any more, then settles once (grid-hold.ts). A move a newer one
 * retargets ends a microtask after the newer one began, so a retarget never lets the holds go between the two.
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

/** The panes' layout moves as a terminal's grid hold (terminal/grid-hold.ts): the host size waits for their end. */
export const LAYOUT_MOVE: HoldSignal = {
  kind: "span",
  live: true,
  active: () => playing > 0,
  subscribe: (listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
