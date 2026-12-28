import type { DocumentStore } from "./idb.ts";

/** How a document is kept: `T` is what the page works with, `unknown` what storage holds. */
export interface DeviceDoc<T> {
  /** The value until the document is read, and for good when it cannot be. */
  readonly initial: T;
  /** The stored document as the page uses it; throws for one this build must not write over. */
  readonly read: (stored: unknown) => T;
  /** What to store for `value`, over the `stored` document it was made from. */
  readonly write: (value: T, stored: unknown) => unknown;
  /** Brings an older document up to date as the page loads; answers what is stored after it. */
  readonly migrate?: (stored: unknown) => Promise<unknown>;
}

/**
 * One document this device keeps, shared by every window: read once, and each change saved at once on top of what is
 * stored then, so a change another window made stays. This window shows such a change with its own next one, or after a
 * reload. Changes are functions of the document and run in order, so one made before the load finishes keeps
 * everything stored.
 */
export class DeviceDocStore<T> {
  #value: T;
  #error: Error | null = null;
  #queue: Promise<void>;
  /** Changes shown here whose save failed: the next save makes them again first. */
  #unsaved: ((current: T) => T)[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #storage: DocumentStore;
  readonly #key: string;
  readonly #doc: DeviceDoc<T>;
  /** Settles once the document was read or could not be ({@link error}); it never rejects. */
  readonly loaded: Promise<void>;

  constructor(storage: DocumentStore, key: string, doc: DeviceDoc<T>) {
    this.#storage = storage;
    this.#key = key;
    this.#doc = doc;
    this.#value = doc.initial;
    this.loaded = this.#load();
    this.#queue = this.loaded;
  }

  get value(): T {
    return this.#value;
  }

  /** Set when the stored document cannot be read; writes are refused so nothing stored is overwritten. */
  get error(): Error | null {
    return this.#error;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Rejects when the change throws or its save fails; the changes after it still run. */
  update(change: (current: T) => T): Promise<void> {
    const applied = this.#queue.then(async () => this.#apply(change));
    this.#queue = applied.catch(() => undefined);
    return applied;
  }

  async #load(): Promise<void> {
    try {
      const stored = await this.#storage.get(this.#key);
      this.#set(this.#doc.read(this.#doc.migrate === undefined ? stored : await this.#doc.migrate(stored)));
    } catch (cause) {
      this.#fail(cause);
    }
  }

  async #apply(change: (current: T) => T): Promise<void> {
    if (this.#error !== null) return;
    const next = change(this.#value);
    if (next === this.#value && this.#unsaved.length === 0) return;
    this.#set(next);
    this.#unsaved.push(change);
    let merged = next;
    await this.#storage.change(this.#key, (stored) => {
      const saved = this.#readAgain(stored);
      merged = this.#replay(saved);
      return merged === saved ? stored : this.#doc.write(merged, stored);
    });
    this.#unsaved = [];
    // With no other window's change in it, this is the document already shown: no need to draw it again.
    if (this.#asText(merged) !== this.#asText(this.#value)) this.#set(merged);
  }

  /** The unsaved changes made on `saved`. One that throws there is dropped: kept, it would fail every later save. */
  #replay(saved: T): T {
    try {
      return this.#unsaved.reduce((doc, each) => each(doc), saved);
    } catch (cause) {
      this.#unsaved = [];
      this.#set(saved);
      throw cause;
    }
  }

  #asText(value: T): string {
    return JSON.stringify(this.#doc.write(value, undefined));
  }

  /** The document as it is now: a newer build in another window may have saved one this build must not write over. */
  #readAgain(stored: unknown): T {
    try {
      return this.#doc.read(stored);
    } catch (cause) {
      this.#fail(cause);
      throw cause;
    }
  }

  #fail(cause: unknown): void {
    this.#error = cause instanceof Error ? cause : new Error(String(cause));
    this.#tell();
  }

  #set(value: T): void {
    if (value === this.#value) return;
    this.#value = value;
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}
