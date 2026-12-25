import { useEffect } from "react";
import { useValue, ValueStore } from "../storage/value-store.ts";

/** The herdr-app panel module of the focused pane (`content.mod`), or null when a terminal or nothing is focused. */
const focused = new ValueStore<string | null>(null);

/** The workspace says which panel module is focused, so a bar outside the layout can follow it. */
export function useShareFocusedPanel(mod: string | null): void {
  useEffect(() => focused.set(mod), [mod]);
}

export const useFocusedPanel = (): string | null => useValue(focused);
