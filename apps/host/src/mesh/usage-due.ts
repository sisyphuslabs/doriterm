import type { RelayUsageDoc } from "@doriface/protocol";

/**
 * The relay usage summary is written when its uplink changes, when a relay session opens, and once its 24-hour total has
 * moved this many bytes since the last write. Roster traffic alone (heartbeats, and the notification each write sends)
 * moves the total by a few hundred bytes a minute, so an idle host no longer rewrites the document every tick, while the
 * meter itself still counts every byte.
 */
export const USAGE_STEP_BYTES = 64 * 1024;

/** The bytes the 24-hour quarters of a usage summary add up to; the total a write is due on. */
export function usageTotal(doc: RelayUsageDoc): number {
  let total = 0;
  for (const quarter of doc.usage?.quarters ?? []) total += quarter.received + quarter.sent;
  return total;
}

/** Whether `doc` is due to be written over `published`, the summary last written (none before the first write). */
export function usageDue(doc: RelayUsageDoc, published: RelayUsageDoc | undefined, opened: boolean): boolean {
  if (published === undefined || opened) return true;
  if (!Bun.deepEquals(published.uplink, doc.uplink)) return true;
  if ((published.usage === null) !== (doc.usage === null)) return true;
  return Math.abs(usageTotal(doc) - usageTotal(published)) >= USAGE_STEP_BYTES;
}

/** The writes of one host's usage summary: what it last wrote, and whether a relay session opened since. */
export class UsageWrites {
  #published: RelayUsageDoc | undefined;
  #opened = false;
  readonly #requestWrite: () => void;

  /** `requestWrite` asks for a publish now, rather than at the next tick. */
  constructor(requestWrite: () => void) {
    this.#requestWrite = requestWrite;
  }

  /** Whether `doc` is due now. */
  due(doc: RelayUsageDoc): boolean {
    return usageDue(doc, this.#published, this.#opened);
  }

  /** `doc` was published; `changed` when the document on the core was rewritten, not found already right. */
  wrote(doc: RelayUsageDoc, changed: boolean): void {
    this.#published = doc;
    // A session's own handshake bytes reach the count after it opens: its snapshot waits until one write lands.
    if (changed) this.#opened = false;
  }

  /** A relay session opened: the next write is due whatever the total. */
  opened(): void {
    this.#opened = true;
    this.#requestWrite();
  }
}
