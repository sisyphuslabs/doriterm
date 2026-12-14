import { type ClientSuite, dialWithSuite, pinAfter, type SecureSession, suiteFor } from "@doriface/crypto";
import type { KeyValueStore } from "../storage/idb.ts";

const PREFIX = "suite-pin:";

/**
 * The entry this browser keeps for a host is there but is not a record's bytes. Like the host's `suite-pins.json`, that
 * fails closed: the pin it can no longer read might be the one that keeps the host hybrid, so nothing is dialed.
 */
export class SuitePinsUnreadableError extends Error {
  override readonly name = "SuitePinsUnreadableError";
  constructor(hostId: string) {
    super(`this browser's suite pin for host ${hostId} is unreadable`);
  }
}

/**
 * The suite records this browser pinned for the hosts it reaches (contract v1.14 "Choosing a kind"), one entry per
 * hostId in the device store (IndexedDB), beside the device keys and the push route, so the page and its service worker
 * read the same pins. A pinned host is only ever dialed with a hybrid kind, whichever stream; only its signed rollback
 * unpins it. A store that is missing or refused rejects every read, and so fails the dial instead of offering X25519.
 */
export class SuitePins {
  readonly #store: KeyValueStore;
  readonly #now: () => number;

  constructor(store: KeyValueStore, now: () => number = Date.now) {
    this.#store = store;
    this.#now = now;
  }

  async get(hostId: string): Promise<Uint8Array | undefined> {
    const stored = await this.#store.get(PREFIX + hostId);
    if (stored === undefined) return undefined;
    if (!(stored instanceof Uint8Array)) throw new SuitePinsUnreadableError(hostId);
    return stored;
  }

  /**
   * What a session that carries no early bytes offers: session-pq-eph once the host is pinned (it has no static key to
   * go stale, so it never meets 4414), the opt-in before.
   */
  async quietSuite(hostId: string): Promise<ClientSuite> {
    return suiteFor(await this.get(hostId), hostId, this.#now(), { staleKey: true });
  }

  /** Dials with what the pin calls for (a 4414 retried once on a fresh attempt), then keeps the record message 2 carried. */
  async dial<T>(
    hostId: string,
    attempt: (suite: ClientSuite) => Promise<T>,
    recordOf: (opened: T) => Pick<SecureSession, "suiteRecord"> | undefined,
  ): Promise<T> {
    const opened = await dialWithSuite(await this.get(hostId), hostId, this.#now(), attempt);
    await this.remember(hostId, recordOf(opened)?.suiteRecord);
    return opened;
  }

  /** Keeps a record a session's message 2 carried, when it verifies for `hostId`; a signed rollback unpins. */
  async remember(hostId: string, received: Uint8Array | undefined): Promise<void> {
    if (received === undefined) return;
    const next = pinAfter(await this.get(hostId), received, hostId);
    if (next.changed) await this.#store.put(PREFIX + hostId, next.record);
  }
}
