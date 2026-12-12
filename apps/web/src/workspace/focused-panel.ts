import { useEffect, useSyncExternalStore } from "react";

/** The herdr-app panel module of the focused pane (`content.mod`), or null when a terminal or nothing is focused. */
let focused: string | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = (): string | null => focused;

/** The workspace says which panel module is focused, so a bar outside the layout can follow it. */
export function useShareFocusedPanel(mod: string | null): void {
  useEffect(() => {
    focused = mod;
    for (const listener of listeners) listener();
  }, [mod]);
}

export const useFocusedPanel = (): string | null => useSyncExternalStore(subscribe, read, read);
