import { useEffect, useSyncExternalStore } from "react";

/** What the palette lists: everything, or only the space's files (+ File, Open file), or its changed files (+ Diff). */
export type PaletteMode = "all" | "files" | "changes";

let mode: PaletteMode | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function set(next: PaletteMode | null): void {
  if (next === mode) return;
  mode = next;
  for (const listener of listeners) listener();
}

export function showPalette(next: PaletteMode): void {
  set(next);
}

/** app.palette: the chord that opens the palette closes it. */
export function togglePalette(): void {
  set(mode === null ? "all" : null);
}

export function closePalette(): void {
  set(null);
}

/** The mode the palette is open in, or null while it is closed. It closes with the workspace that draws it. */
export function usePaletteMode(): PaletteMode | null {
  useEffect(() => closePalette, []);
  return useSyncExternalStore(subscribe, () => mode);
}
