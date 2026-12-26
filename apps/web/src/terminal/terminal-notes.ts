import { useEffect, useSyncExternalStore } from "react";

/**
 * Notes about one terminal, by address, said outside the terminal for the terminal on screen until the person dismisses
 * them (#2257): what it may be missing after a reattach (history-gap-notice.ts), what was typed for it and not sent
 * (unsent-notice.ts). A terminal that ends takes its notes with it (#2292).
 */
export interface TerminalNotes<T> {
  /** Raises or replaces the note for a terminal, unless `keeps` says the note it has stands. */
  readonly note: (address: string, value: T) => void;
  readonly dismiss: (address: string) => void;
  /** Keeps the notes of the terminals in `live` and drops the rest. */
  readonly keepOf: (live: ReadonlySet<string>) => void;
  readonly of: (address: string | null) => T | null;
  readonly subscribe: (listener: () => void) => () => void;
  readonly use: (address: string | null) => T | null;
}

export function terminalNotes<T>(keeps: (now: T, next: T) => boolean = () => false): TerminalNotes<T> {
  const notes = new Map<string, T>();
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const of = (address: string | null): T | null => (address === null ? null : (notes.get(address) ?? null));
  return {
    note(address, value) {
      const now = notes.get(address);
      if (now !== undefined && (now === value || keeps(now, value))) return;
      notes.set(address, value);
      changed();
    },
    dismiss(address) {
      if (notes.delete(address)) changed();
    },
    keepOf(live) {
      let dropped = false;
      for (const address of notes.keys()) {
        if (live.has(address)) continue;
        notes.delete(address);
        dropped = true;
      }
      if (dropped) changed();
    },
    of,
    subscribe,
    use: (address) => useSyncExternalStore(subscribe, () => of(address)),
  };
}

/** Drops the notes of the terminals the loaded feed no longer lists live, for each store in `stores`. */
export function useForgetEndedNotes(
  stores: readonly Pick<TerminalNotes<unknown>, "keepOf">[],
  loaded: boolean,
  terminals: readonly { readonly address: string; readonly state: string }[],
): void {
  useEffect(() => {
    if (!loaded) return;
    const live = new Set(terminals.flatMap((each) => (each.state === "live" ? [each.address] : [])));
    for (const store of stores) store.keepOf(live);
  }, [stores, loaded, terminals]);
}
