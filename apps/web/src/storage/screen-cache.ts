import { deviceStore, type KeyValueStore } from "./idb.ts";
import { SCREEN_CACHE_KEY, withScreenCacheLock } from "./screen-cache-key.ts";
import { browserRecords, type RecordEntry, type RecordStore } from "./screen-records.ts";
import { DELETED_KEY } from "./stored-key.ts";

/** What one terminal last showed. */
export interface CachedScreen {
  readonly cols: number;
  readonly rows: number;
  /** The lines above the screen, oldest first, with their colors; the last `TAIL_LINES` of them are kept. */
  readonly tail: readonly string[];
  readonly screen: string;
  readonly cursor: { readonly row: number; readonly col: number; readonly visible: boolean };
}

export const TAIL_LINES = 200;
/** All records of all hosts together, as stored. */
export const MAX_BYTES = 2 * 1024 * 1024;

interface CacheKey {
  /** Tells this key from the one a later enrollment makes: two CryptoKeys cannot be compared. */
  readonly id: string;
  readonly key: CryptoKey;
}

function isCacheKey(value: unknown): value is CacheKey {
  if (typeof value !== "object" || value === null) return false;
  return typeof Reflect.get(value, "id") === "string" && Reflect.get(value, "key") instanceof CryptoKey;
}

/** The records to drop, least recently shown first, so that what is left fits `limit`. */
export function evicted(entries: readonly RecordEntry[], limit: number): readonly string[] {
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const names: string[] = [];
  for (const entry of entries.toSorted((a, b) => a.shownAt - b.shownAt)) {
    if (total <= limit) break;
    total -= entry.bytes;
    names.push(entry.name);
  }
  return names;
}

/** Another number for a shape this version cannot draw: what an earlier version kept is then ignored. */
const FORMAT = 1;

const screenName = (core: string, address: string): string => JSON.stringify([core, address]);
const workspaceName = (target: string): string => JSON.stringify([target]);

interface Parts {
  readonly storage?: KeyValueStore;
  readonly records?: RecordStore;
  readonly subtle?: SubtleCrypto | null;
  readonly maxBytes?: number;
}

/**
 * The last screen of each terminal and the workspace around it, kept on this device only and sealed with a key that cannot be exported (#3232).
 * It is a convenience and never an error: where the browser cannot seal or keep a screen, nothing is stored and reads
 * find nothing. Use one instance per page: once its key is forgotten (`forgetScreenCache`, in any tab) it stays empty,
 * so a page still showing a terminal of a mesh this device left does not write that terminal down again.
 */
export class ScreenCache {
  readonly #storage: KeyValueStore;
  readonly #records: RecordStore;
  readonly #subtle: SubtleCrypto | null;
  readonly #maxBytes: number;
  #keyId: string | undefined;
  #off = false;

  constructor({ storage = deviceStore, records = browserRecords, subtle, maxBytes = MAX_BYTES }: Parts = {}) {
    this.#storage = storage;
    this.#records = records;
    this.#subtle = subtle === undefined ? (globalThis.crypto?.subtle ?? null) : subtle;
    this.#maxBytes = maxBytes;
  }

  /** Keeps what a terminal of `core` shows now. */
  async writeScreen(core: string, address: string, screen: CachedScreen, shownAt = Date.now()): Promise<void> {
    await this.#write(screenName(core, address), { ...screen, tail: screen.tail.slice(-TAIL_LINES) }, shownAt);
  }

  readScreen(core: string, address: string): Promise<CachedScreen | undefined> {
    return this.#read<CachedScreen>(screenName(core, address));
  }

  /** Terminals of `core` ended: the screens `gone` picks by address go with them. */
  removeScreens(core: string, gone: (address: string) => boolean): Promise<void> {
    const picked = (name: string): boolean => {
      const [of, address]: readonly string[] = JSON.parse(name);
      return of === core && address !== undefined && gone(address);
    };
    return withScreenCacheLock(() => this.#records.remove(picked)).catch(() => undefined);
  }

  /** Keeps the workspace around the screens, by the machine this device dials for it; answers whether it did. */
  writeWorkspace(target: string, workspace: object, shownAt = Date.now()): Promise<boolean> {
    return this.#write(workspaceName(target), workspace, shownAt);
  }

  readWorkspace<T>(target: string): Promise<T | undefined> {
    return this.#read<T>(workspaceName(target));
  }

  async #write(name: string, value: object, shownAt: number): Promise<boolean> {
    const text = new TextEncoder().encode(JSON.stringify({ format: FORMAT, value }));
    return withScreenCacheLock(async () => {
      const stored = await this.#key();
      const key = stored === undefined ? await this.#createKey() : stored;
      if (key === undefined || key === null || this.#subtle === null) return false;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await this.#subtle.encrypt(sealing(iv, name), key, text);
      const bytes = data.byteLength + iv.byteLength;
      // Kept, it would push out every other record and then itself; the older copy is no longer what was shown.
      if (bytes > this.#maxBytes) {
        await this.#records.remove((each) => each === name);
        return true;
      }
      await this.#records.put({ name, bytes, shownAt }, { iv, data }, (all) => evicted(all, this.#maxBytes));
      return true;
    }).catch(() => false);
  }

  async #read<T>(name: string): Promise<T | undefined> {
    try {
      const key = await this.#key();
      if (key === undefined || key === null || this.#subtle === null) return undefined;
      const record = await this.#records.get(name);
      if (record === undefined) return undefined;
      const text = await this.#subtle.decrypt(sealing(record.iv, name), key, record.data);
      // Authenticated by the seal: only this class, holding the key, can have written it, and in this format.
      const kept: { readonly format: number; readonly value: T } = JSON.parse(new TextDecoder().decode(text));
      return kept.format === FORMAT ? kept.value : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The stored key, read on every use so that a forget in another tab holds here at once; undefined when there is none,
   * and null for one WebKit will not hand back now (a locked iPhone, #4735): it is left alone, and asked for again later.
   */
  async #key(): Promise<CryptoKey | undefined | null> {
    if (this.#off || this.#subtle === null) return undefined;
    const stored = await this.#storage.get(SCREEN_CACHE_KEY);
    if (isCacheKey(stored) && (this.#keyId === undefined || this.#keyId === stored.id)) {
      this.#keyId = stored.id;
      return stored.key;
    }
    if (stored === null) return null;
    // Forgotten since this page used it, or nothing this version knows.
    if (this.#keyId !== undefined || stored !== DELETED_KEY) this.#off = true;
    return undefined;
  }

  /** Makes the key, if this browser hands a stored one back; some WebKit builds do not (`keepsStoredKeys`). */
  async #createKey(): Promise<CryptoKey | undefined> {
    if (this.#off || this.#subtle === null) return undefined;
    const key = await this.#subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const made: CacheKey = { id: crypto.randomUUID(), key };
    try {
      await this.#storage.put(SCREEN_CACHE_KEY, made);
      const kept = await this.#key();
      if (kept !== undefined && kept !== null) return kept;
    } catch {
      // Refused to store it or to read it back: the same answer as a key that came back empty.
    }
    this.#off = true;
    await this.#storage.put(SCREEN_CACHE_KEY, DELETED_KEY);
    return undefined;
  }
}

/** The record's name is authenticated with it, so a screen moved under another terminal's name does not open. */
const sealing = (iv: Uint8Array<ArrayBuffer>, name: string) => ({
  name: "AES-GCM",
  iv,
  additionalData: new TextEncoder().encode(name),
});
