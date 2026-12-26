import { useSyncExternalStore } from "react";

/** One value, and who hears of its changes. */
export class ValueStore<T> {
  #value: T;
  readonly #listeners = new Set<() => void>();

  constructor(initial: T) {
    this.#value = initial;
  }

  get value(): T {
    return this.#value;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Tells every listener, unless the value is the one already held. */
  set(value: T): void {
    if (value === this.#value) return;
    this.#value = value;
    for (const listener of this.#listeners) listener();
  }
}

/** The store's value, drawn again as it changes. */
export function useValue<T>(store: Pick<ValueStore<T>, "value" | "subscribe">): T {
  const read = (): T => store.value;
  return useSyncExternalStore(store.subscribe, read, read);
}
