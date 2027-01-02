/**
 * A tiny promise wrapper over one IndexedDB object store. Where IndexedDB is unavailable or denied its
 * calls reject; the settings stores then show the error and refuse writes, and the device key fails,
 * because a key that is not stored would give the device a new identity on every load.
 */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

/** Storage for a whole document that several windows change: each change is made on what is stored at that moment. */
export interface DocumentStore extends KeyValueStore {
  /**
   * Reads `key` and stores what `change` makes of it, in one transaction; settles once that is committed. Nothing is
   * written when `change` returns the value it was given. When it throws, nothing is written and this rejects with that.
   */
  change(key: string, change: (stored: unknown) => unknown): Promise<void>;
}

const DB = "doriface";
const STORE = "device";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.addEventListener("success", () => {
      // Reading the result can itself throw: WebKit 27 stores a CryptoKey, then refuses to clone it back out with a
      // DataCloneError (#3368). Thrown in this listener it would leave the promise pending forever.
      try {
        resolve(req.result);
      } catch (error) {
        reject(error);
      }
    });
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB request failed")));
  });
}

/** A write is stored only once its transaction commits; a request's success can still be rolled back. */
function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    // abort always follows a failed write, with transaction.error set; an earlier error event may not have it yet.
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("IndexedDB transaction did not commit")),
    );
  });
}

let opened: Promise<IDBDatabase> | null = null;

function clearIfCurrent(target: Promise<IDBDatabase>): void {
  if (opened === target) opened = null;
}

function open(): Promise<IDBDatabase> {
  if (opened !== null) return opened;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.addEventListener("upgradeneeded", () => req.result.createObjectStore(STORE));
    req.addEventListener("success", () => {
      // The browser can end a connection under a running page (its storage process died, or the site's data was cleared).
      // Every later call on it throws, so the next one opens again.
      const db = req.result;
      db.addEventListener("close", () => clearIfCurrent(pending), { once: true });
      db.addEventListener(
        "versionchange",
        () => {
          clearIfCurrent(pending);
          db.close();
        },
        { once: true },
      );
      resolve(db);
    });
    req.addEventListener("error", () => reject(req.error ?? new Error("cannot open IndexedDB")));
  });
  opened = pending;
  // A failed open is not remembered: the next call opens again.
  pending.catch(() => clearIfCurrent(pending));
  return pending;
}

function isInvalidState(cause: unknown): boolean {
  return cause instanceof DOMException
    ? cause.name === "InvalidStateError"
    : cause instanceof Error && cause.name === "InvalidStateError";
}

async function openTransaction(mode: IDBTransactionMode): Promise<IDBTransaction> {
  const first = open();
  const db = await first;
  try {
    return db.transaction(STORE, mode);
  } catch (cause) {
    if (!isInvalidState(cause)) throw cause;
    clearIfCurrent(first);
    const fresh = await open();
    return fresh.transaction(STORE, mode);
  }
}

/** Per-device storage. Values are structured-cloned, so CryptoKey objects survive non-extractable. */
export const deviceStore: DocumentStore = {
  async get(key) {
    const transaction = await openTransaction("readonly");
    return request(transaction.objectStore(STORE).get(key));
  },
  async put(key, value) {
    const transaction = await openTransaction("readwrite");
    transaction.objectStore(STORE).put(value, key);
    await committed(transaction);
  },
  async change(key, change) {
    const transaction = await openTransaction("readwrite");
    const store = transaction.objectStore(STORE);
    const read = store.get(key);
    let refused: { readonly cause: unknown } | undefined;
    read.addEventListener("success", () => {
      // An error thrown out of this listener would abort the transaction too, and its own cause would be lost.
      try {
        const stored: unknown = read.result;
        const next = change(stored);
        if (next !== stored) store.put(next, key);
      } catch (cause) {
        refused = { cause };
        transaction.abort();
      }
    });
    await committed(transaction).catch((cause: unknown) => {
      throw refused === undefined ? cause : refused.cause;
    });
  },
};

/** Whether a failed write failed because this store cannot structured-clone the value at all. */
export function refusesToClone(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "DataCloneError";
}

export function memoryStore(): DocumentStore {
  const values = new Map<string, unknown>();
  return {
    get: async (key) => values.get(key),
    put: async (key, value) => {
      values.set(key, value);
    },
    change: async (key, change) => {
      values.set(key, change(values.get(key)));
    },
  };
}
