import type { SessionClass } from "./admission.ts";
import { CloseSignal, Inbox } from "./inbox.ts";
import {
  type ByteLink,
  type CloseListener,
  type DataListener,
  LinkClosedError,
  RelayCloseError,
  type Unsubscribe,
} from "./link.ts";
import { MAX_SESSION_SEND_BYTES } from "./limits.ts";
import { SendWindow, type SendWindowStalls } from "./send-window.ts";
import {
  ACK_INTERVAL_BYTES,
  CloseCode,
  CREDIT_STEP_BYTES,
  encodeClose,
  encodeCredit,
  encodeData,
  MAX_UNACKED_BYTES,
  SESSION_WINDOW_BYTES,
} from "./wire/index.ts";

/** What a session needs from the uplink socket it is multiplexed over. */
export interface SessionTransport {
  /**
   * Hands one frame to the uplink: "sent" when the socket took it, "held" while a batch owns it — `settled` then
   * reports whether the socket actually took it — and "refused" when the uplink can no longer carry frames at all.
   */
  sendFrame(frame: Uint8Array<ArrayBuffer>, settled?: (delivered: boolean) => void): "sent" | "held" | "refused";
  release(sessionId: number): void;
  /** Whether this pending session may become active: false once the host's active-session cap is full for its class. */
  answer(sessionId: number, sessionClass: SessionClass | undefined): boolean;
}

/**
 * One client session as the host sees it: DATA frames on the uplink, demultiplexed by sessionId. The uplink acks every
 * frame on arrival (contract v1.3.1); this session bounds its own undelivered bytes instead, and once the relay grants
 * credit (v1.4) it reports what its reader took, so a client that honours credit never gets near that bound.
 */
export class SessionLink implements ByteLink {
  readonly sessionId: number;
  /** The slot of an IKpsk2 pairing session (the client dialed `?pair=<slot>`); undefined for an ordinary session. */
  readonly pairSlot: string | undefined;
  readonly restore: boolean;
  readonly #transport: SessionTransport;
  readonly #inbox: Inbox;
  readonly #closed = new CloseSignal();
  /** The client credits this host through its acks, so what it leaves uncredited follows the ack interval. */
  readonly #window = new SendWindow(SESSION_WINDOW_BYTES, ACK_INTERVAL_BYTES);
  #backlog = 0;
  #creditFlows = false;
  #uncredited = 0;
  #answered = false;
  #class: SessionClass | undefined;

  constructor(sessionId: number, pairSlot: string | undefined, transport: SessionTransport, restore = false) {
    this.sessionId = sessionId;
    this.pairSlot = pairSlot;
    this.restore = restore;
    this.#transport = transport;
    this.#inbox = new Inbox(
      (error) => this.#end(error instanceof Error ? error : new Error(String(error)), true),
      (chunk) => this.#taken(chunk.byteLength),
    );
  }

  /** True once the host has sent DATA on this session: it is active, not pending (contract "Session admission"). */
  get answered(): boolean {
    return this.#answered;
  }

  /** Who this session serves, once the host's handshake told; it decides admission at the active cap (#3488). */
  get sessionClass(): SessionClass | undefined {
    return this.#class;
  }

  /** Called by the host's handshake before it answers; a session already active keeps the class it was admitted as. */
  classify(sessionClass: SessionClass): void {
    if (!this.#answered) this.#class = sessionClass;
  }

  send(bytes: Uint8Array): Promise<void> {
    if (this.#closed.fired) return Promise.reject(new LinkClosedError(`session ${this.sessionId} is closed`));
    if (bytes.byteLength > MAX_SESSION_SEND_BYTES) {
      const cap = `the relay's ${MAX_SESSION_SEND_BYTES}-byte message cap`;
      return Promise.reject(new RangeError(`${bytes.byteLength} bytes exceed ${cap}`));
    }
    if (!this.#answered) {
      if (!this.#transport.answer(this.sessionId, this.#class)) {
        const refused = new RelayCloseError(CloseCode.RateLimited, "the host's active session cap is full");
        this.#end(refused, true, CloseCode.RateLimited);
        return Promise.reject(refused);
      }
      this.#answered = true;
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const go = (): void => {
      const lost = new LinkClosedError(`the uplink carrying session ${this.sessionId} is closed`);
      const verdict = this.#transport.sendFrame(encodeData(this.sessionId, bytes), (delivered) =>
        delivered ? resolve() : reject(lost),
      );
      if (verdict === "sent") resolve();
      else if (verdict === "refused") reject(lost);
    };
    this.#window.admit(bytes.byteLength, go, reject);
    return promise;
  }

  /** Bytes that can be admitted immediately without waiting for session credit; undefined when unrestricted. */
  availableWindow(): number | undefined {
    return this.#window.available();
  }

  /** Credit stalls of this session's window toward the client. */
  get stalls(): SendWindowStalls {
    return this.#window.stalls;
  }

  /** Called by the uplink with each CREDIT for this session; false when it credits bytes never sent. */
  credited(bytes: number): boolean {
    this.#creditFlows = true;
    this.#reportCredit();
    return this.#window.credit(bytes);
  }

  onData(listener: DataListener): Unsubscribe {
    return this.#inbox.add(listener);
  }

  onClose(listener: CloseListener): Unsubscribe {
    return this.#closed.add(listener);
  }

  /**
   * Ends the session and tells the client, through the relay, with `code` (a normal close by default). The relay
   * passes on the codes a WebSocket endpoint may send and reports any other as a normal close.
   */
  close(code: number = CloseCode.Normal, reason = ""): void {
    this.#end(code === CloseCode.Normal ? undefined : new RelayCloseError(code, reason), true, code);
  }

  /** Called by the uplink with each DATA payload for this session. */
  deliver(payload: Uint8Array): void {
    if (this.#closed.fired) return;
    this.#backlog += payload.byteLength;
    if (this.#backlog > MAX_UNACKED_BYTES) return this.close(CloseCode.IdleTimeout, "session too far behind");
    this.#inbox.push(payload);
  }

  /** The client left (CLOSE from the relay) or the uplink dropped; nothing is sent back. */
  ended(code: number): void {
    this.#end(code === CloseCode.Normal ? undefined : new RelayCloseError(code, "session ended"), false);
  }

  #taken(bytes: number): void {
    this.#backlog -= bytes;
    this.#uncredited += bytes;
    this.#reportCredit();
  }

  #reportCredit(): void {
    if (!this.#creditFlows || this.#closed.fired || this.#uncredited < CREDIT_STEP_BYTES) return;
    this.#transport.sendFrame(encodeCredit(this.sessionId, this.#uncredited));
    this.#uncredited = 0;
  }

  #end(error: Error | undefined, tellRelay: boolean, code?: number): void {
    if (this.#closed.fired) return;
    if (tellRelay) {
      const sent = code ?? (error === undefined ? CloseCode.Normal : CloseCode.InternalError);
      this.#transport.sendFrame(encodeClose(this.sessionId, sent));
    }
    this.#transport.release(this.sessionId);
    this.#inbox.clear();
    this.#window.drop(new LinkClosedError(`session ${this.sessionId} is closed`));
    this.#closed.fire(error);
  }
}
