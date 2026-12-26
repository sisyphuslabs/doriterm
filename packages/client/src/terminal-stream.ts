import {
  encodeCredit,
  encodeFrame,
  encodeResize,
  FrameKind,
  INPUT_PIECE_BYTES,
  readPosition,
  readResize,
  readSizeControl,
  type AttachResult,
  type SizeControlNotice,
  type OutputPosition,
  type Display,
  type Frame,
  type Terminal,
} from "@doriface/protocol";
import { HcConnectionClosedError } from "./errors.ts";
import { CreditReturn } from "./credit-return.ts";
import { Listeners, type Unsubscribe } from "./listeners.ts";
import { closeFromPayload, connectionClose, type StreamClose } from "./stream-close.ts";
import type { ChannelHandler } from "./wire.ts";

export interface StreamWire {
  sendBytes(bytes: Uint8Array, timing?: "immediate" | "microtask"): void;
  send(channel: number, kind: number, payload?: Uint8Array): void;
  /** A channel's CLOSE, which a closed or dead link just skips. */
  sendClose(channel: number): void;
  unregister(channel: number): void;
  /** The link went silent: true when it takes the loss and the connection stays (see ByteLink.lost). */
  lost?(reason: Error): boolean;
}

interface ViewerWire extends StreamWire {
  retireViewer(channel: number): void;
}

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

type Queued =
  | { readonly kind: "data"; readonly bytes: Uint8Array }
  | { readonly kind: "resize"; readonly size: TerminalSize }
  | { readonly kind: "position"; readonly position: OutputPosition }
  | { readonly kind: "sizeControl"; readonly notice: SizeControlNotice };

const MAX_U16 = 0xffff;
const utf8 = new TextEncoder();

/**
 * One attached terminal channel. Output that arrives before the first `onData` listener is held,
 * so the first paint (which follows the attach reply immediately) is never lost.
 */
export class TerminalStream implements ChannelHandler {
  readonly channel: number;
  readonly terminal: Terminal;
  readonly attachResult: AttachResult;
  /** True when keystroke-free answers may go out as AUTOMATIC_INPUT (kind 6) instead of DATA. */
  readonly automaticInput: boolean;
  /** True when the attach negotiated ordered size control: SIZE_CONTROL notices come in order with the output (#4098). */
  readonly sizeControl: boolean;
  readonly autoCredit: boolean;
  readonly #wire: ViewerWire;
  readonly #returned: CreditReturn;
  readonly #data = new Listeners<Uint8Array>();
  readonly #resize = new Listeners<TerminalSize>();
  readonly #sizeControl = new Listeners<SizeControlNotice>();
  readonly #closeListeners = new Listeners<StreamClose>();
  readonly #closed = Promise.withResolvers<StreamClose>();
  #queue: Queued[] | undefined = [];
  #uncredited = 0;
  #size: TerminalSize;
  #position: OutputPosition | null = null;
  #state: "open" | "closing" | "closed" = "open";
  #closeInfo: StreamClose | undefined;

  constructor(
    wire: ViewerWire,
    result: AttachResult,
    automaticInput: boolean,
    autoCredit: boolean,
    sizeControl = false,
  ) {
    this.#wire = wire;
    this.channel = result.channel;
    this.#returned = new CreditReturn(result.channel, (frame) => wire.sendBytes(frame, "microtask"));
    this.terminal = result.terminal;
    this.attachResult = result;
    this.automaticInput = automaticInput;
    this.sizeControl = sizeControl;
    this.autoCredit = autoCredit;
    this.#size = { cols: result.terminal.cols, rows: result.terminal.rows };
  }

  get state(): "open" | "closing" | "closed" {
    return this.#state;
  }

  /** The grid this viewer last set, or the core last announced to an observer. */
  get size(): TerminalSize {
    return this.#size;
  }

  /**
   * Where this stream is in the terminal's output: the last POSITION the core sent plus the DATA delivered since. Null
   * on a stream that did not ask for positions, or before its first paint.
   */
  get position(): OutputPosition | null {
    return this.#position;
  }

  onData(listener: (bytes: Uint8Array) => void): Unsubscribe {
    const unsubscribe = this.#data.add(listener);
    const queued = this.#queue;
    this.#queue = undefined;
    for (const item of queued ?? []) this.#emit(item);
    return unsubscribe;
  }

  /** Core-to-observer RESIZE (granted `resize_notifications`): apply it before later data. */
  onResize(listener: (size: TerminalSize) => void): Unsubscribe {
    return this.#resize.add(listener);
  }

  /**
   * SIZE_CONTROL on a negotiated stream: the pty's grid and whether this viewer leads, delivered between the DATA before
   * and after it. Subscribe before {@link onData}: notices that arrived first are held with the output and come in order.
   */
  onSizeControl(listener: (notice: SizeControlNotice) => void): Unsubscribe {
    return this.#sizeControl.add(listener);
  }

  onClose(listener: (close: StreamClose) => void): Unsubscribe {
    const info = this.#closeInfo;
    if (info === undefined) return this.#closeListeners.add(listener);
    queueMicrotask(() => listener(info));
    return () => {};
  }

  /**
   * Human input. False when the stream is no longer open and nothing of it went out; the connection's end says what became
   * of input that went out in part. `between` runs after each piece of a large input but its last.
   */
  write(data: string | Uint8Array, between?: () => void): boolean {
    return this.#input(FrameKind.Data, data, between);
  }

  /** One piece of human input with its mark's frame (contract v1.15) in the same write. False when the stream is closed. */
  writeMarked(mark: Uint8Array, piece: Uint8Array): boolean {
    if (this.#state !== "open") return false;
    const input = encodeFrame(this.channel, FrameKind.Data, piece);
    const both = new Uint8Array(mark.byteLength + input.byteLength);
    both.set(mark);
    both.set(input, mark.byteLength);
    return this.#sent(() => this.#wire.sendBytes(both));
  }

  /** Answers the viewer's terminal generated itself; sent as DATA when the path lacks kind 6. */
  writeAutomatic(data: string | Uint8Array): boolean {
    return this.#input(this.automaticInput ? FrameKind.AutomaticInput : FrameKind.Data, data);
  }

  resize(cols: number, rows: number): boolean {
    if (!isGridSide(cols) || !isGridSide(rows)) throw new RangeError(`grid ${cols}x${rows} is outside 1..${MAX_U16}`);
    if (this.#state !== "open") return false;
    if (!this.#sent(() => this.#wire.sendBytes(encodeResize(this.channel, cols, rows)))) return false;
    this.#size = { cols, rows };
    return true;
  }

  focus(gained: boolean): boolean {
    return this.#control(FrameKind.Focus, new Uint8Array([gained ? 1 : 0]));
  }

  facts(display: Display): boolean {
    return this.#control(FrameKind.Facts, utf8.encode(JSON.stringify(display)));
  }

  /** Returns credit for output the consumer has rendered. Only for streams with `autoCredit: false`. */
  consumed(bytes: number): void {
    if (!Number.isInteger(bytes) || bytes < 0 || bytes > this.#uncredited) {
      throw new RangeError(`consumed(${bytes}) exceeds the ${this.#uncredited} uncredited bytes on this stream`);
    }
    this.#uncredited -= bytes;
    // Keep manual credit on the consumer's draw schedule (#560), not on the automatic quiet timer.
    if (bytes > 0 && this.#state === "open")
      this.#sent(() => this.#wire.sendBytes(encodeCredit(this.channel, bytes), "microtask"));
  }

  /** Detaches this viewer; resolves when the core confirms with its own CLOSE. */
  close(): Promise<StreamClose> {
    if (this.#state === "open") {
      this.#state = "closing";
      this.#returned.discard();
      this.#wire.sendClose(this.channel);
    }
    return this.#closed.promise;
  }

  /** Retire a stale relayed viewer locally. Even CLOSE can be lost before the core swaps its line (#4113). */
  retireForReconnect(): void {
    if (this.#state !== "open") return;
    this.#finish(closeFromPayload(new Uint8Array(), true), true);
  }

  frame(frame: Frame): void {
    switch (frame.kind) {
      case FrameKind.Data:
        if (this.#state === "open") this.#deliver({ kind: "data", bytes: frame.payload });
        return;
      case FrameKind.Resize:
        if (this.#state === "open" && frame.payload.byteLength === 4) {
          this.#deliver({ kind: "resize", size: readResize(frame.payload) });
        }
        return;
      case FrameKind.Position:
        if (this.#state !== "open") return;
        if (this.sizeControl) {
          if (frame.payload.byteLength === 5) {
            this.#deliver({ kind: "sizeControl", notice: readSizeControl(frame.payload) });
          }
        } else if (frame.payload.byteLength === 16) {
          this.#deliver({ kind: "position", position: readPosition(frame.payload) });
        }
        return;
      case FrameKind.Close:
        this.#finish(closeFromPayload(frame.payload, this.#state === "closing"));
        return;
      default:
        return;
    }
  }

  connectionClosed(error: Error | undefined): void {
    this.#finish(connectionClose(error));
  }

  #deliver(item: Queued): void {
    if (this.#queue === undefined) {
      this.#emit(item);
    } else {
      this.#queue.push(item.kind === "data" ? { kind: "data", bytes: item.bytes.slice() } : item);
    }
  }

  #emit(item: Queued): void {
    switch (item.kind) {
      case "data":
        this.#credit(item.bytes.byteLength);
        if (this.#position !== null) {
          const offset = this.#position.offset + item.bytes.byteLength;
          // An inexact offset could skip bytes. Fall back to repaint until the next POSITION.
          this.#position = Number.isSafeInteger(offset) ? { epoch: this.#position.epoch, offset } : null;
        }
        this.#data.emit(item.bytes);
        return;
      case "position":
        this.#position = item.position;
        return;
      case "resize":
        this.#size = item.size;
        this.#resize.emit(item.size);
        return;
      case "sizeControl":
        this.#size = { cols: item.notice.cols, rows: item.notice.rows };
        this.#sizeControl.emit(item.notice);
        return;
    }
  }

  #credit(bytes: number): void {
    if (bytes === 0 || this.#state !== "open") return;
    if (this.autoCredit) this.#returned.add(bytes);
    else this.#uncredited += bytes;
  }

  #input(kind: number, data: string | Uint8Array, between?: () => void): boolean {
    if (this.#state !== "open") return false;
    const bytes = typeof data === "string" ? utf8.encode(data) : data;
    for (let offset = 0; offset < bytes.byteLength; offset += INPUT_PIECE_BYTES) {
      if (offset > 0) between?.();
      const chunk = bytes.subarray(offset, offset + INPUT_PIECE_BYTES);
      // What went out is not taken back: refused as a whole, the caller would send its beginning a second time.
      if (!this.#sent(() => this.#wire.send(this.channel, kind, chunk))) return offset > 0;
    }
    return true;
  }

  #control(kind: number, payload: Uint8Array): boolean {
    if (this.#state !== "open") return false;
    return this.#sent(() => this.#wire.send(this.channel, kind, payload));
  }

  /**
   * Sends on the wire; false when the link refused the write, as when its socket went away before the wire learned it
   * (the wire is closed now, and this stream with it). Callers read false as a stream that is no longer open, the
   * contract `write` already states; a thrown error here escaped as an uncaught page error (#403).
   */
  #sent(send: () => void): boolean {
    try {
      send();
      return true;
    } catch (error) {
      if (error instanceof HcConnectionClosedError) return false;
      throw error;
    }
  }

  #finish(info: StreamClose, retire = false): void {
    if (this.#state === "closed") return;
    this.#state = "closed";
    this.#returned.discard();
    this.#closeInfo = info;
    if (retire) this.#wire.retireViewer(this.channel);
    else this.#wire.unregister(this.channel);
    this.#closeListeners.emit(info);
    this.#closed.resolve(info);
  }
}

function isGridSide(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_U16;
}
