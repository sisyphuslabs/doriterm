import type { KeyValueStore } from "./idb.ts";
import { DELETED_KEY } from "./stored-key.ts";

/** Where the key that seals the screen cache is kept, beside the device's own keys. */
export const SCREEN_CACHE_KEY = "screen-cache-key";
/** A database of its own, so that forgetting the cache deletes all of it. */
export const SCREEN_CACHE_DB = "doriface-screens";

let chain: Promise<unknown> = Promise.resolve();

/**
 * One at a time writes or forgets, in the order asked for, so no write that began before a forget lands after it: in this
 * page through one chain, and across tabs through a Web Lock where the browser has them.
 */
export function withScreenCacheLock<T>(action: () => Promise<T>): Promise<T> {
  const locked = async (): Promise<T> => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks === undefined ? action() : locks.request("doriface-screen-cache", action);
  };
  const result = chain.then(locked, locked);
  chain = result;
  return result;
}

/** Settles when the database is gone, or when the browser will delete it once another tab lets go of it. */
function deleteRecords(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve();
    const request = indexedDB.deleteDatabase(SCREEN_CACHE_DB);
    for (const end of ["success", "blocked", "error"]) request.addEventListener(end, () => resolve());
  });
}

/**
 * Forgets every screen this device remembers (#3232). The key goes first: what it sealed cannot be read again even when
 * deleting the records fails, so only a key that stays is an error.
 */
export const forgetScreenCache = (storage: KeyValueStore): Promise<void> =>
  withScreenCacheLock(async () => {
    await storage.put(SCREEN_CACHE_KEY, DELETED_KEY);
    await deleteRecords().catch(() => undefined);
  });
