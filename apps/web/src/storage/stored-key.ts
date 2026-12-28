import { type KeyValueStore, refusesToClone } from "./idb.ts";
import { type KeyName, OwnKeyError } from "./key-authority.ts";

/** A stored key the browser will not hand back now. It may still be there, so nothing may replace or delete it. */
export class KeyUnreadableError extends OwnKeyError {
  override readonly name = "KeyUnreadableError";
  readonly key: KeyName;

  constructor(key: KeyName) {
    super("This device's keys cannot be read right now. Unlock the device, then try again.");
    this.key = key;
  }
}

/** What a deleted key is stored as. Unlike null, no browser answers it for a key that is still there (#4735). */
export const DELETED_KEY = undefined;

const PROBE = "key-read.probe";

/** Whether a person has this page in front of them, so the device is unlocked; never so in a service worker. */
const pageInUse = (): boolean => typeof document !== "undefined" && document.visibilityState === "visible";

/**
 * Whether a null stored by an earlier release, which deleted keys that way, is a deletion. It is while a CryptoKey stored
 * now comes back. A store that refuses to clone one says so locked or not (#1634, #3368), so there the page must be in use.
 * The probe protects nothing: it is left in place and overwritten.
 */
async function nullMeansDeleted(storage: KeyValueStore, subtle: SubtleCrypto, inUse: () => boolean): Promise<boolean> {
  const key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  try {
    await storage.put(PROBE, key);
    return (await storage.get(PROBE)) instanceof CryptoKey;
  } catch (cause) {
    if (refusesToClone(cause)) return inUse();
    throw cause;
  }
}

/**
 * Reads a stored key. WebKit answers null for a record whose CryptoKey it cannot unwrap, as on a locked iPhone (#4735), so
 * a null is a missing key only when `nullMeansDeleted` and it is still null after that; otherwise the read fails and the
 * key is left alone.
 */
export async function readStoredKey(storage: KeyValueStore, key: KeyName, inUse = pageInUse): Promise<unknown> {
  const stored = await storage.get(key);
  const subtle = globalThis.crypto?.subtle;
  if (stored !== null || subtle === undefined) return stored;
  if (!(await nullMeansDeleted(storage, subtle, inUse))) throw new KeyUnreadableError(key);
  return storage.get(key);
}
