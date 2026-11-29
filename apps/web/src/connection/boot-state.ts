import { useSyncExternalStore } from "react";

/**
 * Whether start-up has read what this device is joined to and started its connection. Until then the connection reads
 * `unconfigured` because nothing has been loaded, not because nothing is joined, so a screen that chooses between the
 * workspace and Join a mesh waits for this (#3022).
 */
export class BootState {
  #settled = false;
  readonly #listeners = new Set<() => void>();

  get settled(): boolean {
    return this.#settled;
  }

  settle(): void {
    if (this.#settled) return;
    this.#settled = true;
    for (const listener of this.#listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

export const bootState = new BootState();

export function useBootSettled(state: BootState = bootState): boolean {
  return useSyncExternalStore(
    state.subscribe,
    () => state.settled,
    () => state.settled,
  );
}
