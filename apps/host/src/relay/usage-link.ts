import type { SessionInfo, Unsubscribe } from "@doriface/crypto";
import { peerOfSession, type UsageTap } from "./usage-meter.ts";

type DataListener = (bytes: Uint8Array) => void | Promise<void>;
type CloseListener = (error: Error | undefined) => void;

/** A relay link as the host uses one: a session on its uplink, or a client socket it dialed itself. */
export interface RelayLink {
  send(bytes: Uint8Array): void | Promise<void>;
  onData(listener: DataListener): Unsubscribe;
  onClose(listener: CloseListener): Unsubscribe;
  close(code?: number, reason?: string): void;
}

/**
 * A relay link that adds each payload's length to a {@link UsageTap}: what it receives as each chunk reaches its reader,
 * what it sends once the link took it. It reads no byte, holds none, and changes nothing that is sent. Only the first
 * reader counts, so a chunk with two readers counts once.
 */
export class MeteredLink implements RelayLink {
  readonly #link: RelayLink;
  readonly #tap: UsageTap;
  #counting = true;

  constructor(link: RelayLink, tap: UsageTap) {
    this.#link = link;
    this.#tap = tap;
    link.onClose(() => tap.end());
  }

  send(bytes: Uint8Array): Promise<void> {
    const length = bytes.byteLength;
    return Promise.resolve(this.#link.send(bytes)).then(() => this.#tap.sent(length));
  }

  onData(listener: DataListener): Unsubscribe {
    if (!this.#counting) return this.#link.onData(listener);
    this.#counting = false;
    const tap = this.#tap;
    return this.#link.onData((bytes) => {
      tap.received(bytes.byteLength);
      return listener(bytes);
    });
  }

  onClose(listener: CloseListener): Unsubscribe {
    return this.#link.onClose(listener);
  }

  close(code?: number, reason?: string): void {
    this.#link.close(code, reason);
  }

  /** The handshake named the other end: the bytes so far, and from now on, go to its row. */
  peerKnown(info: Pick<SessionInfo, "kind" | "remoteStatic" | "stream">): void {
    this.#tap.label(peerOfSession(info));
  }
}
