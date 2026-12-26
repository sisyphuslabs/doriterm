import { useSyncExternalStore } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";

const KEY = "doriface.terminal.native-surfaces";

/**
 * Whether a program's surfaces (the Doriterm Surface Protocol) are drawn natively: off unless this device stored `on`,
 * because answering a program's hello hands its screen to the surface it opens.
 */
class NativeSurfacesStore {
  #value = guardedLocalStorage().getItem(KEY) === "on";
  readonly #listeners = new Set<() => void>();
  get value(): boolean {
    return this.#value;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  set(value: boolean): void {
    this.#value = value;
    guardedLocalStorage().setItem(KEY, value ? "on" : "off");
    for (const listener of this.#listeners) listener();
  }
}

export const nativeSurfacesStore = new NativeSurfacesStore();

export function useNativeSurfaces(): boolean {
  return useSyncExternalStore(nativeSurfacesStore.subscribe, () => nativeSurfacesStore.value);
}
