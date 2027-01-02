import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import { Listeners } from "../storage/listeners.ts";

const DISMISSED_VERSION_KEY = "doriface.update.dismissed-version";

/**
 * An update waiting to be applied: a new service worker (the web app reloads into it) or a release the desktop app
 * staged (it restarts into it). It lights the sidebar's Settings dot, shows the top banner unless dismissed, and
 * Settings offers to apply it.
 */
export interface PendingUpdate {
  readonly apply: "reload" | "restart";
  /** The staged release's version; a waiting service worker has none. */
  readonly version?: string;
  readonly run: () => void;
}

export class UpdateStore {
  #pending: PendingUpdate | null = null;
  #dismissed = false;
  #skippedVersion: string | null;
  readonly #storage: StorageLike;
  readonly #listeners = new Listeners();

  constructor(storage: StorageLike = guardedLocalStorage()) {
    this.#storage = storage;
    this.#skippedVersion = storage.getItem(DISMISSED_VERSION_KEY);
  }

  get pending(): PendingUpdate | null {
    return this.#pending;
  }

  get bannerUpdate(): PendingUpdate | null {
    const pending = this.#pending;
    if (pending === null || this.#dismissed) return null;
    if (pending.version !== undefined && pending.version === this.#skippedVersion) return null;
    return pending;
  }

  readonly subscribe = this.#listeners.subscribe;

  set(pending: PendingUpdate | null): void {
    const changed = pending?.version !== this.#pending?.version || pending?.apply !== this.#pending?.apply;
    this.#pending = pending;
    if (pending === null || changed) this.#dismissed = false;
    this.#notify();
  }

  /** The release the desktop app staged, or null once it has none to restart into. A waiting service worker stays. */
  setStaged(version: string | null, install: () => void): void {
    if (version !== null) this.set({ apply: "restart", version, run: install });
    else if (this.#pending?.apply === "restart") this.set(null);
  }

  /** Hides the top banner for this session without forgetting the version across launches. */
  dismissBanner(): void {
    if (this.#dismissed) return;
    this.#dismissed = true;
    this.#notify();
  }

  /** Hides the top banner for this version across launches; Settings keeps offering it. */
  skipVersion(): void {
    const version = this.#pending?.version;
    if (version !== undefined) {
      this.#skippedVersion = version;
      this.#storage.setItem(DISMISSED_VERSION_KEY, version);
    }
    this.#dismissed = true;
    this.#notify();
  }

  #notify(): void {
    this.#listeners.notify();
  }
}

export const updateStore = new UpdateStore();

export function usePendingUpdate(): PendingUpdate | null {
  return useSyncExternalStore(
    updateStore.subscribe,
    () => updateStore.pending,
    () => updateStore.pending,
  );
}

export function useUpdateBanner(store: UpdateStore = updateStore): PendingUpdate | null {
  return useSyncExternalStore(
    store.subscribe,
    () => store.bannerUpdate,
    () => store.bannerUpdate,
  );
}
