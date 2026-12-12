/** `omo.entry`: how a feature was reached. */
export type FeatureEntry = "menu" | "shortcut" | "palette" | "key_bar" | "context_menu" | "agent";

let current: FeatureEntry | undefined;

/**
 * Runs `run` with `entry` as the way in for every feature it puts to use. Actions run synchronously from the key, the
 * palette or a menu that chose them, so the entry is said once where the action is dispatched rather than threaded
 * through every handler; a feature used outside any such run has no entry.
 */
export function withFeatureEntry<T>(entry: FeatureEntry | undefined, run: () => T): T {
  if (entry === undefined) return run();
  const outer = current;
  current = entry;
  try {
    return run();
  } finally {
    current = outer;
  }
}

/** The entry of the action running now, if any. */
export const currentFeatureEntry = (): FeatureEntry | undefined => current;
