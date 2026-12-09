import {
  base64urlDecode,
  base64urlEncode,
  type ClientSuite,
  dialWithSuite,
  pinAfter,
  type SecureSession,
  suiteFor,
} from "@doriface/crypto";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

const KEY = "doriface.suite-pins";

/**
 * The suite records this browser pinned for the hosts it reaches (contract v1.14 "Choosing a kind"), by hostId. A pinned
 * host is only ever dialed with a hybrid kind, whichever stream; only its signed rollback unpins it.
 */
export class SuitePins {
  readonly #storage: StorageLike;
  readonly #now: () => number;

  constructor(storage: StorageLike = guardedLocalStorage(), now: () => number = Date.now) {
    this.#storage = storage;
    this.#now = now;
  }

  get(hostId: string): Uint8Array | undefined {
    const pinned = this.#read()[hostId];
    return pinned === undefined ? undefined : base64urlDecode(pinned);
  }

  /**
   * What a session that carries no early bytes offers: session-pq-eph once the host is pinned (it has no static key to
   * go stale, so it never meets 4414), the opt-in before.
   */
  quietSuite(hostId: string): ClientSuite {
    return suiteFor(this.get(hostId), hostId, this.#now(), { staleKey: true });
  }

  /** Dials with what the pin calls for (a 4414 retried once on a fresh attempt), then keeps the record message 2 carried. */
  async dial<T>(
    hostId: string,
    attempt: (suite: ClientSuite) => Promise<T>,
    recordOf: (opened: T) => Pick<SecureSession, "suiteRecord"> | undefined,
  ): Promise<T> {
    const opened = await dialWithSuite(this.get(hostId), hostId, this.#now(), attempt);
    this.remember(hostId, recordOf(opened)?.suiteRecord);
    return opened;
  }

  /** Keeps a record a session's message 2 carried, when it verifies for `hostId`; a signed rollback unpins. */
  remember(hostId: string, received: Uint8Array | undefined): void {
    const pins = this.#read();
    const pinned = pins[hostId];
    const next = pinAfter(pinned === undefined ? undefined : base64urlDecode(pinned), received, hostId);
    if (!next.changed) return;
    const { [hostId]: _dropped, ...others } = pins;
    const kept = next.record === undefined ? others : { ...others, [hostId]: base64urlEncode(next.record) };
    this.#storage.setItem(KEY, JSON.stringify(kept));
  }

  #read(): Readonly<Record<string, string>> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.#storage.getItem(KEY) ?? "{}");
    } catch {
      parsed = {};
    }
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  }
}

let shared: SuitePins | undefined;

/** This page's pins, over its own local storage. */
export const browserSuitePins = (): SuitePins => (shared ??= new SuitePins());
