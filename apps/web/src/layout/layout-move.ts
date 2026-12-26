import type { HoldSignal } from "../terminal/grid-hold.ts";

let playing = 0;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of listeners) listener();
};

/**
 * A pane's layout move is playing until `move` ends: every terminal keeps its grid until no move plays any more, then
 * settles once (grid-hold.ts), and native browser views re-place once the animation lands. A move a newer one retargets
 * ends a microtask after the newer one began, so a retarget never lets listeners settle between the two.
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

/** The panes' layout moves as a hold signal: terminals and browser views wait for their end. */
export const LAYOUT_MOVE: HoldSignal = {
  kind: "span",
  active: () => playing > 0,
  subscribe: (listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
