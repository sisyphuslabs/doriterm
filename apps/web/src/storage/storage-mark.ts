import { useSyncExternalStore } from "react";
import { runsInstalled } from "../device/install.ts";
import { type KeepingStore, type StorageKeeping, storageKeepingStore } from "./keep-storage.ts";
import { CONTAINERS, type Container, KEEPING, oneOf } from "./mark-words.ts";
import { deviceStore, type KeyValueStore } from "./idb.ts";

export type { Container } from "./mark-words.ts";

/** Answered by the Worker (src/worker.ts): an HttpOnly marker that outlives a wipe of the app's script storage. */
export const STORAGE_MARK_PATH = "/storage-mark";

/**
 * What an empty launch learns. `removed`: Doriterm dropped the pairing here itself, since its keys were missing.
 * `cleared`: this container was paired and its storage is gone, nobody here knows why; the
 * container and keep answer are null for a mark written before they were recorded. `sibling`: the other container was
 * paired, and iOS copied its cookie here when the app was added to the Home Screen, so nothing here was cleared.
 */
export type StorageMark =
  | { readonly kind: "new" }
  | { readonly kind: "removed" }
  | { readonly kind: "cleared"; readonly container: Container | null; readonly kept: StorageKeeping | null }
  | { readonly kind: "sibling"; readonly from: Container };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const browserFetch: Fetch = (url, init) => fetch(url, init);

const NEW: StorageMark = { kind: "new" };

/** Kept beside the pairing it replaces, so it is gone with a wiped storage: then nobody knows why. It names no mesh. */
const REMOVED_KEY = "mesh.pairing-removed";

/** Doriterm drops this device's last pairing itself, because the pairing's keys are not in the storage any more (#5238). */
export const notePairingRemoved = (storage: KeyValueStore = deviceStore): Promise<void> =>
  storage.put(REMOVED_KEY, "keys-missing");

const forgetRemoval = (storage: KeyValueStore): Promise<void> => storage.put(REMOVED_KEY, null).catch(() => undefined);

class MarkStore {
  #value: StorageMark = NEW;
  #listeners = new Set<() => void>();
  get value(): StorageMark {
    return this.#value;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  set(value: StorageMark): void {
    if (value === this.#value) return;
    this.#value = value;
    for (const listener of this.#listeners) listener();
  }
}

/** What this launch's marker said; `new` until an empty launch reads it, and again once the device is marked. */
export const storageMarkStore = new MarkStore();

export function useStorageMark(): StorageMark {
  const read = (): StorageMark => storageMarkStore.value;
  return useSyncExternalStore(storageMarkStore.subscribe, read, read);
}

export const currentContainer = (): Container => (runsInstalled() ? "app" : "tab");

/** A Worker from before the mark named its container answers `{ paired: true }` alone: a missing field is unknown. */
function parseMark(here: Container, body: unknown): StorageMark {
  if (typeof body !== "object" || body === null || Reflect.get(body, "paired") !== true) return NEW;
  const raw: unknown = Reflect.get(body, "container");
  const container = oneOf(CONTAINERS, raw);
  if (raw !== null && raw !== undefined && container === undefined) return NEW;
  if (container !== undefined && container !== here) return { kind: "sibling", from: container };
  const kept = oneOf(KEEPING, Reflect.get(body, "kept"));
  return { kind: "cleared", container: container ?? null, kept: knownKeeping(kept) };
}

const knownKeeping = (kept: (typeof KEEPING)[number] | undefined): StorageKeeping | null =>
  kept === undefined || kept === "unknown" ? null : kept;

/**
 * Reads the marker on a launch that holds no identity; a pairing Doriterm dropped itself is known without it. A mark that cannot be read (offline, an old deploy with no
 * Worker route) is a new device: the launch goes on to Join a mesh as before.
 */
export async function readStorageMark(
  here: Container,
  fetcher: Fetch = browserFetch,
  storage: KeyValueStore = deviceStore,
): Promise<StorageMark> {
  let mark = NEW;
  try {
    if ((await storage.get(REMOVED_KEY).catch(() => null)) === "keys-missing") {
      storageMarkStore.set({ kind: "removed" });
      return storageMarkStore.value;
    }
    const response = await fetcher(STORAGE_MARK_PATH, { cache: "no-store", credentials: "same-origin" });
    if (response.ok) mark = parseMark(here, await response.json());
  } catch {
    mark = NEW;
  }
  storageMarkStore.set(mark);
  return mark;
}

interface OpeningStore {
  readonly state: { readonly phase: string };
  subscribe(listener: () => void): () => void;
}

interface Marking {
  readonly container: Container;
  readonly keeping: KeepingStore;
}

/**
 * Leaves the marker when the device's first connection opens (from then on it holds an identity worth missing), and
 * writes it again whenever the browser's keep answer changes, so the mark that outlives a wipe says which container was
 * paired and what the browser had promised it.
 */
export function markWhenOpen(
  store: OpeningStore,
  { container, keeping }: Marking = { container: currentContainer(), keeping: storageKeepingStore },
  fetcher: Fetch = browserFetch,
  storage: KeyValueStore = deviceStore,
): void {
  let written: string | null = null;
  // Writes go out one at a time, so an older answer's POST can never land after a newer one and overwrite the cookie.
  let queue: Promise<unknown> = Promise.resolve();
  const write = (): void => {
    const kept = keeping.value ?? "unknown";
    if (kept === written) return;
    written = kept;
    const body = JSON.stringify({ container, kept });
    queue = queue.then(() =>
      fetcher(STORAGE_MARK_PATH, { method: "POST", credentials: "same-origin", body }).catch(() => undefined),
    );
  };
  const opened = (): void => {
    storageMarkStore.set(NEW);
    void forgetRemoval(storage);
    write();
    keeping.subscribe(write);
  };
  if (store.state.phase === "open") return opened();
  const unsubscribe = store.subscribe(() => {
    if (store.state.phase !== "open") return;
    unsubscribe();
    opened();
  });
}

/** A device that leaves its last mesh on purpose, or joins again after it was removed from one, takes the marker with it. */
export function forgetStorageMark(fetcher: Fetch = browserFetch): Promise<void> {
  return fetcher(STORAGE_MARK_PATH, { method: "DELETE", credentials: "same-origin" }).then(
    () => undefined,
    () => undefined,
  );
}
