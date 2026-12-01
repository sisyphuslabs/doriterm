/**
 * A terminal's screen as this page mirrors it from the core's stream (#3269): what the card for a waiting agent reads,
 * on each batch of output as it lands, instead of asking the core for its screen and waiting for the dialog to draw.
 */
export interface MirroredScreen {
  /** One line per row, as screenText reads the page's grid. */
  readonly text: () => string;
  /** The cursor's row on that screen, once the grid is up. */
  readonly cursorRow: () => number | undefined;
  /** Resolves once output this page has already received is written to the grid (at once when none waits). */
  readonly idle: (signal?: AbortSignal) => Promise<void>;
  /** Runs `listener` after each batch of output is written; returns how to stop. */
  readonly onWritten: (listener: () => void) => () => void;
}

const mirrored = new Map<string, MirroredScreen>();
const watchers = new Map<string, Set<() => void>>();

const told = (address: string) => {
  for (const watcher of watchers.get(address) ?? []) watcher();
};

/** Shares the view's screen for `address` while it is mounted; returns how to take it back. */
export function shareScreen(address: string, screen: MirroredScreen): () => void {
  mirrored.set(address, screen);
  told(address);
  return () => {
    if (mirrored.get(address) !== screen) return;
    mirrored.delete(address);
    told(address);
  };
}

/** The screen this page mirrors for `address`, when a view of it is mounted. */
export const mirroredScreen = (address: string): MirroredScreen | undefined => mirrored.get(address);

/** Runs `watcher` whenever a view of `address` starts or stops sharing its screen; returns how to stop. */
export function onMirroredScreen(address: string, watcher: () => void): () => void {
  const set = watchers.get(address) ?? new Set();
  watchers.set(address, set.add(watcher));
  return () => {
    set.delete(watcher);
    if (set.size === 0) watchers.delete(address);
  };
}
