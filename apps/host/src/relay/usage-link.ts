import type { SessionInfo, Unsubscribe } from "@doriface/crypto";
import { peerOfSession, type UsageTap } from "./usage-meter.ts";

type DataListener = (bytes: Uint8Array) => void | Promise<void>;
type CloseListener = (error: Error | undefined) => void;

/** A relay link as the host uses one: a session on its uplink, or a client socket it dialed itself. */
export interface RelayLink {
  send(bytes: Uint8Array): void | Promise<void>;
  onData(listener: DataListener): Unsubscribe;
  onClose(listener: CloseListener): Unsubscribe;
  availableWindow?(): number | undefined;
  close(code?: number, reason?: string): void;
}

/**
 * A relay link that adds each payload's length to a {@link UsageTap}: what it receives as each chunk reaches its readers,
 * what it sends once the link took it. It reads no byte, holds none, and changes nothing that is sent. Its readers share
 * one subscription on the link while there is any, so a chunk counts once however many read it, and a link with none
 * left holds its chunks as it would unmetered (a restore request reads its two messages one reader after another).
 */
export class MeteredLink implements RelayLink {
  readonly #link: RelayLink;
  readonly #tap: UsageTap;
  readonly #readers = new Set<DataListener>();
  #release: Unsubscribe | undefined;

  constructor(link: RelayLink, tap: UsageTap) {
    this.#link = link;
    this.#tap = tap;
    link.onClose(() => tap.end());
  }

  /** A link that took the bytes at once counts them at once; one that takes them later counts them when it has. */
  send(bytes: Uint8Array): Promise<void> {
    const length = bytes.byteLength;
    const taking = this.#link.send(bytes);
    if (taking === undefined) {
      this.#tap.sent(length);
      return Promise.resolve();
    }
    return taking.then(() => this.#tap.sent(length));
  }

  onData(listener: DataListener): Unsubscribe {
    this.#readers.add(listener);
    this.#release ??= this.#link.onData((bytes) => this.#deliver(bytes));
    return () => {
      if (!this.#readers.delete(listener) || this.#readers.size > 0) return;
      this.#release?.();
      this.#release = undefined;
    };
  }

  #deliver(bytes: Uint8Array): void | Promise<void> {
    this.#tap.received(bytes.byteLength);
    const waits: Promise<void>[] = [];
    for (const reader of Array.from(this.#readers)) {
      const wait = reader(bytes);
      if (wait !== undefined) waits.push(wait);
    }
    if (waits.length === 0) return undefined;
    return Promise.all(waits).then(() => undefined);
  }

  onClose(listener: CloseListener): Unsubscribe {
    return this.#link.onClose(listener);
  }

  availableWindow(): number | undefined {
    return this.#link.availableWindow?.();
  }

  close(code?: number, reason?: string): void {
    this.#link.close(code, reason);
  }

  /** The handshake named the other end: the bytes so far, and from now on, go to its row. */
  peerKnown(info: Pick<SessionInfo, "kind" | "remoteStatic" | "stream">): void {
    this.#tap.label(peerOfSession(info));
  }
}
