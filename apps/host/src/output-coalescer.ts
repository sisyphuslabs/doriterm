import { MAX_PLAINTEXT } from "@doriface/crypto";
import type { DataHandler } from "./link.ts";

/** One 60 Hz frame: rapid burst reads inside this window pack into one Noise record; idle writes flush at 0 ms. */
export const COALESCE_WINDOW_MS = 16;

export interface OutputCoalescerOptions<TTimer = ReturnType<typeof setTimeout>> {
  readonly windowMs?: number;
  readonly maxBytes?: number;
  readonly now?: () => number;
  readonly schedule?: (callback: () => void, delayMs: number) => TTimer;
  readonly cancel?: (handle: TTimer) => void;
  readonly onError?: (error: unknown) => void;
}

/**
 * Leading-edge adaptive byte coalescer for `hc connect` stdout chunks:
 * - Idle / interactive writes (`now - lastSentAt >= windowMs` and empty buffer) flush immediately with 0 ms delay.
 * - Active burst reads within `windowMs` accumulate up to `maxBytes` (`MAX_PLAINTEXT`, 65 519 bytes) and flush either
 *   immediately on reaching `maxBytes` or when the `windowMs` timer expires.
 * - Preserves exact byte order and serial backpressure (`DataHandler` is never invoked concurrently).
 * - `flush()` drains any buffered tail bytes before EOF; `destroy()` cancels pending timers immediately.
 */
export class OutputCoalescer<TTimer = ReturnType<typeof setTimeout>> {
  readonly #handler: DataHandler;
  readonly #windowMs: number;
  readonly #maxBytes: number;
  readonly #now: () => number;
  readonly #schedule: (callback: () => void, delayMs: number) => TTimer;
  readonly #cancel: (handle: TTimer) => void;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #chunks: Uint8Array[] = [];
  #buffered = 0;
  #lastSentAt = Number.NEGATIVE_INFINITY;
  #timer: TTimer | undefined;
  #inFlight: Promise<void> | undefined;
  #closed = false;

  constructor(handler: DataHandler, options: OutputCoalescerOptions<TTimer> = {}) {
    this.#handler = handler;
    this.#windowMs = options.windowMs ?? COALESCE_WINDOW_MS;
    this.#maxBytes = options.maxBytes ?? MAX_PLAINTEXT;
    this.#now = options.now ?? (() => performance.now());
    this.#schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs) as unknown as TTimer);
    this.#cancel = options.cancel ?? ((handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>));
    this.#onError = options.onError;
  }

  get bufferedBytes(): number {
    return this.#buffered;
  }

  async push(chunk: Uint8Array): Promise<void> {
    if (this.#closed || chunk.byteLength === 0) return;
    if (this.#inFlight !== undefined) {
      await this.#waitInFlight();
      if (this.#closed) return;
    }
    if (this.#buffered === 0 && this.#now() - this.#lastSentAt >= this.#windowMs) {
      this.#clearTimer();
      await this.#deliver(chunk);
      return;
    }
    this.#chunks.push(chunk);
    this.#buffered += chunk.byteLength;
    await this.#drainFull();
    if (!this.#closed && this.#buffered > 0 && this.#timer === undefined) {
      const delay = Math.max(0, this.#windowMs - (this.#now() - this.#lastSentAt));
      this.#timer = this.#schedule(() => {
        void this.#onTimer();
      }, delay);
    }
  }

  /** Flushes all buffered tail bytes cleanly (e.g. before EOF). */
  async flush(): Promise<void> {
    this.#clearTimer();
    if (this.#inFlight !== undefined) {
      await this.#waitInFlight();
    }
    await this.#drainAll();
  }

  /** Stops any pending flush timer and discards unsent buffered bytes. */
  destroy(): void {
    this.#closed = true;
    this.#clearTimer();
    this.#chunks.length = 0;
    this.#buffered = 0;
  }

  async #drainFull(): Promise<void> {
    if (this.#closed || this.#buffered < this.#maxBytes) return;
    this.#clearTimer();
    await this.#deliver(this.#take(this.#maxBytes));
    return this.#drainFull();
  }

  async #drainAll(): Promise<void> {
    if (this.#closed || this.#buffered === 0) return;
    await this.#deliver(this.#take(this.#maxBytes));
    return this.#drainAll();
  }

  async #onTimer(): Promise<void> {
    this.#timer = undefined;
    if (this.#closed || this.#buffered === 0) return;
    if (this.#inFlight !== undefined) {
      await this.#waitInFlight(true);
      if (this.#closed || this.#buffered === 0) return;
    }
    try {
      await this.#drainAll();
    } catch (error) {
      this.#onError?.(error);
    }
  }

  async #waitInFlight(swallow = false): Promise<void> {
    const pending = this.#inFlight;
    if (pending === undefined) return;
    await (swallow ? pending.catch(() => undefined) : pending);
    return this.#waitInFlight(swallow);
  }

  #deliver(bytes: Uint8Array): Promise<void> {
    this.#lastSentAt = this.#now();
    const tracked = Promise.try(() => this.#handler(bytes)).finally(() => {
      if (this.#inFlight === tracked) this.#inFlight = undefined;
    });
    this.#inFlight = tracked;
    return tracked;
  }

  #take(limit: number): Uint8Array {
    const first = this.#chunks[0];
    if (first === undefined) return new Uint8Array(0);
    if (this.#chunks.length === 1 && first.byteLength <= limit) {
      this.#chunks.length = 0;
      this.#buffered = 0;
      return first;
    }
    const size = Math.min(limit, this.#buffered);
    const out = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const head = this.#chunks[0];
      if (head === undefined) break;
      const need = size - offset;
      if (head.byteLength <= need) {
        out.set(head, offset);
        offset += head.byteLength;
        this.#chunks.shift();
      } else {
        out.set(head.subarray(0, need), offset);
        this.#chunks[0] = head.subarray(need);
        offset += need;
      }
    }
    this.#buffered -= offset;
    return out;
  }

  #clearTimer(): void {
    if (this.#timer === undefined) return;
    this.#cancel(this.#timer);
    this.#timer = undefined;
  }
}
