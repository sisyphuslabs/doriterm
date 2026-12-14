import type { InstallIdStore, QueuedTelemetryRecord, TelemetryQueue } from "./types.ts";

const DEFAULT_MAX_MEMORY_QUEUE = 500;

function randomHex32(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class MemoryInstallIdStore implements InstallIdStore {
  #id: string | undefined;

  read(): string | undefined {
    return this.#id;
  }

  readOrCreate(): string {
    this.#id ??= randomHex32();
    return this.#id;
  }

  remove(): void {
    this.#id = undefined;
  }

  rotate(): string {
    this.#id = randomHex32();
    return this.#id;
  }
}

export class MemoryTelemetryQueue implements TelemetryQueue {
  readonly #maxRecords: number;
  #items: QueuedTelemetryRecord[] = [];

  constructor(maxRecords = DEFAULT_MAX_MEMORY_QUEUE) {
    this.#maxRecords = Math.max(1, maxRecords);
  }

  enqueue(record: QueuedTelemetryRecord): void {
    this.#items.push(record);
    if (this.#items.length > this.#maxRecords) {
      this.#items = this.#items.slice(this.#items.length - this.#maxRecords);
    }
  }

  peekBatch(limit: number): readonly QueuedTelemetryRecord[] {
    return this.#items.slice(0, Math.max(1, limit));
  }

  remove(ids: readonly string[]): void {
    const drop = new Set(ids);
    this.#items = this.#items.filter((item) => !drop.has(item.id));
  }

  purge(): void {
    this.#items = [];
  }

  size(): number {
    return this.#items.length;
  }
}
