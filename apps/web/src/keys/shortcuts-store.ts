import { useValue, ValueStore } from "../storage/value-store.ts";

const shown = new ValueStore(false);

/** herdr-app's app.help: the chord that opens the shortcuts dialog closes it. */
export function toggleShortcuts(): void {
  shown.set(!shown.value);
}

export function closeShortcuts(): void {
  shown.set(false);
}

export const useShortcutsShown = (): boolean => useValue(shown);
