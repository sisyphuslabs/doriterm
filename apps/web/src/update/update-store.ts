import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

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
  #listeners = new Set<() => void>();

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

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  set(pending: PendingUpdate | null): void {
    const changed = pending?.version !== this.#pending?.version || pending?.apply !== this.#pending?.apply;
    this.#pending = pending;
    if (pending === null || changed) this.#dismissed = false;
    this.#notify();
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
    for (const listener of this.#listeners) listener();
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
