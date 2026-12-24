import { guardedLocalStorage, type StorageLike } from "./guarded.ts";

/**
 * Settings of this device in localStorage, one value for every open tab: a change is saved at once, and a change another
 * tab saves is taken as it lands.
 */
export class LocalDocStore<T extends object> {
  readonly #key: string;
  readonly #read: (storage: StorageLike) => T;
  readonly #storage: () => StorageLike;
  #value: T;
  /** The settings this tab changed since storage last kept one of its writes: a refused write holds for this session. */
  #unsaved: Partial<T> = {};
  readonly #listeners = new Set<() => void>();

  constructor(key: string, read: (storage: StorageLike) => T, storage: () => StorageLike = guardedLocalStorage) {
    this.#key = key;
    this.#read = read;
    this.#storage = storage;
    this.#value = read(storage());
    // The browser tells every tab but the one that wrote.
    if (typeof window !== "undefined")
      window.addEventListener("storage", (event) => {
        if (event.key === key) this.#set({ ...this.#stored(), ...this.#unsaved });
      });
  }

  get value(): T {
    return this.#value;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Saves `change` on top of what storage holds now, not of what this tab last read: another open tab may have written
   * since, and what it removed or added must stay so (#2602). So `change` names only this tab's own edit; one that
   * depends on the saved value is a function of it.
   */
  update(change: Partial<T> | ((saved: T) => Partial<T>)): void {
    const now = { ...this.#stored(), ...this.#unsaved };
    this.#unsaved = { ...this.#unsaved, ...(typeof change === "function" ? change(now) : change) };
    const next = { ...now, ...this.#unsaved };
    const text = JSON.stringify(next);
    const storage = this.#storage();
    storage.setItem(this.#key, text);
    if (storage.getItem(this.#key) === text) this.#unsaved = {};
    this.#set(next);
  }

  /** Takes what storage holds now, for a decision that must not wait for the browser to tell of another tab's change. */
  refresh(): void {
    const now = { ...this.#stored(), ...this.#unsaved };
    if (JSON.stringify(now) !== JSON.stringify(this.#value)) this.#set(now);
  }

  /** What storage holds; this tab's own value when it holds nothing or refuses the read, never the defaults instead. */
  #stored(): T {
    const storage = this.#storage();
    return storage.getItem(this.#key) === null ? this.#value : this.#read(storage);
  }

  #set(value: T): void {
    this.#value = value;
    for (const listener of this.#listeners) listener();
  }
}
