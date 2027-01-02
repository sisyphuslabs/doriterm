import { SCREEN_CACHE_DB } from "./screen-cache-key.ts";

/** One sealed value: AES-GCM ciphertext and the nonce it was made with. */
export interface SealedRecord {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

/** What is known of a record without opening it. */
export interface RecordEntry {
  readonly name: string;
  readonly bytes: number;
  /** When its terminal was last on screen (epoch ms). */
  readonly shownAt: number;
}

export interface RecordStore {
  get(name: string): Promise<SealedRecord | undefined>;
  /** Stores one record and deletes those `evict` names out of all entries, the new one included, in one transaction. */
  put(
    entry: RecordEntry,
    record: SealedRecord,
    evict: (entries: readonly RecordEntry[]) => readonly string[],
  ): Promise<void>;
  /** Deletes the records whose names `gone` picks. */
  remove(gone: (name: string) => boolean): Promise<void>;
}

const RECORDS = "records";
/** Sizes and times apart from the records, so choosing what to evict does not read every screen. */
const ENTRIES = "entries";

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB request failed")));
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("IndexedDB transaction did not commit")),
    );
  });
}

let opened: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opened !== null) return opened;
  const request = indexedDB.open(SCREEN_CACHE_DB, 1);
  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore(RECORDS);
    request.result.createObjectStore(ENTRIES, { keyPath: "name" });
  });
  const opening = settled(request).then((db) => {
    // Another tab forgets the device: let go, or its delete waits for this page to close.
    db.addEventListener("versionchange", () => {
      db.close();
      opened = null;
    });
    db.addEventListener("close", () => {
      opened = null;
    });
    return db;
  });
  opened = opening;
  opening.catch(() => {
    opened = null;
  });
  return opening;
}

export const browserRecords: RecordStore = {
  async get(name) {
    const db = await open();
    const record: SealedRecord | undefined = await settled(db.transaction(RECORDS).objectStore(RECORDS).get(name));
    return record;
  },
  async put(entry, record, evict) {
    const transaction = (await open()).transaction([RECORDS, ENTRIES], "readwrite");
    const done = committed(transaction);
    const records = transaction.objectStore(RECORDS);
    const entries = transaction.objectStore(ENTRIES);
    records.put(record, entry.name);
    entries.put(entry);
    const all: IDBRequest<RecordEntry[]> = entries.getAll();
    all.addEventListener("success", () => {
      for (const name of evict(all.result)) {
        records.delete(name);
        entries.delete(name);
      }
    });
    await done;
  },
  async remove(gone) {
    const transaction = (await open()).transaction([RECORDS, ENTRIES], "readwrite");
    const done = committed(transaction);
    const entries = transaction.objectStore(ENTRIES);
    const all: IDBRequest<RecordEntry[]> = entries.getAll();
    all.addEventListener("success", () => {
      for (const { name } of all.result) {
        if (!gone(name)) continue;
        transaction.objectStore(RECORDS).delete(name);
        entries.delete(name);
      }
    });
    await done;
  },
};
