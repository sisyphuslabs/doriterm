import { useSyncExternalStore } from "react";

/** Answered by the Worker (src/worker.ts): an HttpOnly marker that outlives a wipe of the app's script storage. */
export const STORAGE_MARK_PATH = "/storage-mark";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const browserFetch: Fetch = (url, init) => fetch(url, init);

class ClearedStore {
  #value = false;
  #listeners = new Set<() => void>();
  get value(): boolean {
    return this.#value;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  set(value: boolean): void {
    if (value === this.#value) return;
    this.#value = value;
    for (const listener of this.#listeners) listener();
  }
}

/** True when this launch found no identity but the device was paired before: the browser cleared its storage. */
export const storageClearedStore = new ClearedStore();

export function useStorageCleared(): boolean {
  const read = (): boolean => storageClearedStore.value;
  return useSyncExternalStore(storageClearedStore.subscribe, read, read);
}

/**
 * Reads the marker on a launch that holds no identity. A mark that cannot be read (offline, an old deploy with no
 * Worker route) means no notice: the launch goes on to Join a mesh as before.
 */
export async function readStorageMark(fetcher: Fetch = browserFetch): Promise<boolean> {
  let cleared = false;
  try {
    const response = await fetcher(STORAGE_MARK_PATH, { cache: "no-store", credentials: "same-origin" });
    const body: unknown = response.ok ? await response.json() : undefined;
    cleared = typeof body === "object" && body !== null && "paired" in body && body.paired === true;
  } catch {
    cleared = false;
  }
  storageClearedStore.set(cleared);
  return cleared;
}

interface OpeningStore {
  readonly state: { readonly phase: string };
  subscribe(listener: () => void): () => void;
}

/** Leaves the marker once, when the device's first connection opens: from then on it holds an identity worth missing. */
export function markWhenOpen(store: OpeningStore, fetcher: Fetch = browserFetch): void {
  let marked = false;
  const mark = (): void => {
    if (marked || store.state.phase !== "open") return;
    marked = true;
    storageClearedStore.set(false);
    void fetcher(STORAGE_MARK_PATH, { method: "POST", credentials: "same-origin" }).catch(() => undefined);
  };
  mark();
  if (marked) return;
  const unsubscribe = store.subscribe(() => {
    mark();
    if (marked) unsubscribe();
  });
}

/** A device that leaves its last mesh on purpose takes the marker with it, so its next launch is a plain new device. */
export function forgetStorageMark(fetcher: Fetch = browserFetch): Promise<void> {
  return fetcher(STORAGE_MARK_PATH, { method: "DELETE", credentials: "same-origin" }).then(
    () => undefined,
    () => undefined,
  );
}
