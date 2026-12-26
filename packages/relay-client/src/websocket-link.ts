import { AckCounter, keepAlive } from "./flow-control.ts";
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
import { SendWindow } from "./send-window.ts";
import { type WakeClock, watchWake } from "./wake-watch.ts";
import { closeSocket, isOpen } from "./socket.ts";
import {
  CloseCode,
  CREDIT_STEP_BYTES,
  parseCreditText,
  PING_INTERVAL_MS,
  PONG,
  SESSION_WINDOW_BYTES,
} from "./wire/index.ts";

/**
 * A binary relay WebSocket as a ByteLink: one message in, one chunk out. It acks what it receives and pings the relay
 * so the relay neither stalls nor reaps it. A non-normal close carries a RelayCloseError. With `credit` (the link
 * dialed `?credit=1`), the relay's `c:<n>` texts carry the host's consumption and sends past the window wait.
 */
export class WebSocketLink implements ByteLink {
  readonly #ws: WebSocket;
  readonly #inbox: Inbox;
  readonly #closed = new CloseSignal();
  readonly #acks = new AckCounter();
  readonly #stopPings: () => void;
  readonly #stopWake: () => void;
  readonly #window = new SendWindow(SESSION_WINDOW_BYTES, CREDIT_STEP_BYTES);
  readonly #credit: boolean;
  #closeCode: number | undefined;
  #heardAt = performance.now();

  /** With `wakeClock`, a link a device program holds open is dropped soon after a sleep it cannot have survived (#3485). */
  constructor(
    ws: WebSocket,
    pingIntervalMs = PING_INTERVAL_MS,
    options: { readonly credit?: boolean; readonly wakeClock?: WakeClock | undefined } = {},
  ) {
    this.#ws = ws;
    this.#credit = options.credit === true;
    ws.binaryType = "arraybuffer";
    this.#inbox = new Inbox(
      (error) => this.#shut(CloseCode.InternalError, "data listener failed", error),
      (chunk) => this.#consumed(chunk.byteLength),
    );
    this.#stopPings = keepAlive(ws, pingIntervalMs);
    const { wakeClock } = options;
    this.#stopWake =
      wakeClock === undefined ? () => {} : watchWake(ws, (why) => this.#shut(CloseCode.IdleTimeout, why), wakeClock);
    ws.addEventListener("message", (event: MessageEvent<unknown>) => {
      // The relay answers pings itself, so a pong says nothing about the host.
      if (event.data === PONG) return;
      this.#heardAt = performance.now();
      if (this.#credit && typeof event.data === "string" && event.data.startsWith("c:")) {
        return this.#credited(event.data);
      }
      if (!(event.data instanceof ArrayBuffer)) return this.#shut(CloseCode.UnsupportedData, "binary messages only");
      this.#inbox.push(new Uint8Array(event.data));
    });
    ws.addEventListener("close", (event: CloseEvent) => this.#finish(event.code, event.reason));
  }

  /**
   * When (`performance.now()`) the host last showed that it is there: its data, or the credit for what it took. During an
   * upload credit is the only sign. A new link counts from its start.
   */
  heardAt(): number {
    return this.#heardAt;
  }

  /** The close code once closed, e.g. 4404 when the host is offline. */
  get closeCode(): number | undefined {
    return this.#closeCode;
  }

  send(bytes: Uint8Array): void {
    if (this.#closed.fired || !isOpen(this.#ws)) throw new LinkClosedError("relay socket is closed");
    if (bytes.byteLength > MAX_SESSION_SEND_BYTES) {
      throw new RangeError(`${bytes.byteLength} bytes exceed the relay's ${MAX_SESSION_SEND_BYTES}-byte session cap`);
    }
    this.#window.admit(
      bytes.byteLength,
      () => {
        if (isOpen(this.#ws)) this.#ws.send(bytes);
      },
      () => {},
    );
  }

  /** Resolves once every send has gone to the socket, none still waiting for credit. */
  drained(): Promise<void> {
    return this.#window.drained();
  }

  onData(listener: DataListener): Unsubscribe {
    return this.#inbox.add(listener);
  }

  onClose(listener: CloseListener): Unsubscribe {
    return this.#closed.add(listener);
  }

  /**
   * A link given up as silent (4408) may be sound: at 1000 the host would end the session that is to go on over the next
   * one. Here it is a close like any other.
   */
  close(code?: number): void {
    if (isOpen(this.#ws)) closeSocket(this.#ws, code === CloseCode.IdleTimeout ? code : CloseCode.Normal, "");
    this.#finish(CloseCode.Normal, "");
  }

  #credited(text: string): void {
    const bytes = parseCreditText(text);
    if (bytes === undefined || !this.#window.credit(bytes)) this.#shut(CloseCode.RelayProtocolError, "bad credit");
  }

  /** Acks once listeners took the bytes, so a slow consumer slows the sender instead of growing the inbox. */
  #consumed(bytes: number): void {
    const ack = this.#acks.ackFor(bytes);
    if (ack !== undefined && isOpen(this.#ws)) this.#ws.send(ack);
  }

  #shut(code: number, reason: string, cause?: unknown): void {
    if (isOpen(this.#ws)) closeSocket(this.#ws, code, reason);
    this.#finish(code, reason, cause);
  }

  #finish(code: number, reason: string, cause?: unknown): void {
    if (this.#closed.fired) return;
    this.#stopPings();
    this.#stopWake();
    this.#closeCode = code;
    this.#inbox.clear();
    this.#window.drop(new LinkClosedError("relay socket is closed"));
    this.#closed.fire(code === CloseCode.Normal ? undefined : new RelayCloseError(code, reason, { cause }));
  }
}
