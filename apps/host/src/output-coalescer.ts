import { MAX_PLAINTEXT } from "@doriface/crypto";
import { HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import type { DataHandler } from "./link.ts";

/** One 60 Hz frame: while someone types, burst reads inside it pack into one Noise record; the first leaves at 0 ms. */
export const COALESCE_WINDOW_MS = 16;
/** How long after the last user input the output still counts as an answer to it and keeps the 0 ms leading edge. */
export const INTERACTIVE_WINDOW_MS = 500;
/**
 * With nobody typing, output (an agent streaming, a TUI repainting at 20-50 Hz) waits this long after its first byte so
 * every chunk in the window leaves as one Noise record: at most ~13 records/s instead of one per read.
 */
export const IDLE_COALESCE_WINDOW_MS = 75;

/** The largest answer that leaves ahead of the window: one a program's output need not wait for. */
const SMALL_ANSWER_BYTES = 1_024;

/** Whether a chunk is exactly one small frame of the RPC channel. One that only looks so changes when bytes leave, not which. */
function isSmallAnswer(chunk: Uint8Array): boolean {
  if (chunk.byteLength < HEADER_BYTES || chunk.byteLength > SMALL_ANSWER_BYTES) return false;
  const view = new DataView(chunk.buffer, chunk.byteOffset, HEADER_BYTES);
  return view.getUint32(0, true) === RPC_CHANNEL && view.getUint32(5, true) + HEADER_BYTES === chunk.byteLength;
}

/** Shared by relay pipes on one gateway. Only the deadline is shared. Each pipe owns its bytes and timer. */
export interface IdleOutputWindow {
  deadline: number;
}

export interface OutputCoalescerOptions<TTimer = ReturnType<typeof setTimeout>> {
  readonly windowMs?: number;
  readonly idleWindowMs?: number;
  readonly idleWindow?: IdleOutputWindow | undefined;
  readonly interactiveWindowMs?: number;
  readonly maxBytes?: number;
  readonly now?: () => number;
  readonly schedule?: (callback: () => void, delayMs: number) => TTimer;
  readonly cancel?: (handle: TTimer) => void;
  readonly onError?: (error: unknown) => void;
}

/**
 * Adaptive byte coalescer for `hc connect` stdout chunks, in two modes:
 * - Interactive (within `interactiveWindowMs` of `markInput()`, or of construction): leading edge. A write after
 *   `windowMs` of quiet with an empty buffer flushes at 0 ms; burst reads inside `windowMs` wait for its timer. Small
 *   answers have a window of their own: an echo never waits for an answer.
 * - Unattended (no input for `interactiveWindowMs`): trailing edge. The first buffered byte starts an `idleWindowMs`
 *   timer and everything read before it fires leaves as one record.
 * In both, the buffer flushes at once on reaching `maxBytes` (`MAX_PLAINTEXT`, 65 519 bytes), and `markInput()` flushes
 * output held by an unattended timer right away. Byte order and serial backpressure hold (`DataHandler` is never invoked
 * concurrently); `flush()` drains buffered tail bytes before EOF; `destroy()` cancels pending timers immediately.
 */
export class OutputCoalescer<TTimer = ReturnType<typeof setTimeout>> {
  readonly #handler: DataHandler;
  readonly #windowMs: number;
  readonly #idleWindowMs: number;
  readonly #idleWindow: IdleOutputWindow | undefined;
  readonly #interactiveWindowMs: number;
  readonly #maxBytes: number;
  readonly #now: () => number;
  readonly #schedule: (callback: () => void, delayMs: number) => TTimer;
  readonly #cancel: (handle: TTimer) => void;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #chunks: Uint8Array[] = [];
  #buffered = 0;
  #lastSentAt = Number.NEGATIVE_INFINITY;
  #lastAnswerAt = Number.NEGATIVE_INFINITY;
  /** Whether anything but small answers is buffered. */
  #holdsOutput = false;
  /** A coalescer starts interactive: it exists because a client just attached, and its first screen should not wait. */
  #lastInputAt: number;
  #timer: TTimer | undefined;
  /** Whether the pending timer is an unattended one, which user input cuts short. */
  #idleTimer = false;
  #inFlight: Promise<void> | undefined;
  #closed = false;

  constructor(handler: DataHandler, options: OutputCoalescerOptions<TTimer> = {}) {
    this.#handler = handler;
    this.#windowMs = options.windowMs ?? COALESCE_WINDOW_MS;
    this.#idleWindow = options.idleWindow;
    this.#idleWindowMs = options.idleWindowMs ?? IDLE_COALESCE_WINDOW_MS;
    this.#interactiveWindowMs = options.interactiveWindowMs ?? INTERACTIVE_WINDOW_MS;
    this.#maxBytes = options.maxBytes ?? MAX_PLAINTEXT;
    this.#now = options.now ?? (() => performance.now());
    this.#schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs) as unknown as TTimer);
    this.#cancel = options.cancel ?? ((handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>));
    this.#onError = options.onError;
    this.#lastInputAt = this.#now();
  }

  get bufferedBytes(): number {
    return this.#buffered;
  }

  get interactive(): boolean {
    return this.#now() - this.#lastInputAt < this.#interactiveWindowMs;
  }

  /** Records user input on this session: output goes back to 0 ms leading-edge flushes, and held output leaves now. */
  markInput(): void {
    this.#lastInputAt = this.#now();
    if (this.#closed || !this.#idleTimer) return;
    this.#clearTimer();
    void this.#onTimer();
  }

  async push(chunk: Uint8Array): Promise<void> {
    if (this.#closed || chunk.byteLength === 0) return;
    if (this.#inFlight !== undefined) {
      await this.#waitInFlight();
      if (this.#closed) return;
    }
    const interactive = this.interactive;
    const answer = interactive && isSmallAnswer(chunk);
    const quietMs = this.#now() - (answer ? this.#lastAnswerAt : this.#lastSentAt);
    const leads = interactive && !this.#holdsOutput && quietMs >= this.#windowMs;
    if (leads && this.#buffered === 0) {
      this.#clearTimer();
      await this.#deliver(chunk, !answer);
      return;
    }
    // Output does not wait for answers held back before it: it leaves by its own window and takes them along.
    if (interactive && !answer && !this.#holdsOutput) this.#clearTimer();
    this.#chunks.push(chunk);
    this.#buffered += chunk.byteLength;
    if (!answer) this.#holdsOutput = true;
    if (leads && !answer) return this.#drainAll();
    await this.#drainFull();
    if (!this.#closed && this.#buffered > 0 && this.#timer === undefined) {
      const delay = interactive ? Math.max(0, this.#windowMs - quietMs) : this.#idleDelay();
      this.#idleTimer = !interactive;
      this.#timer = this.#schedule(() => {
        this.#timer = undefined;
        this.#idleTimer = false;
        void this.#onTimer();
      }, delay);
    }
  }

  /** Let staggered sessions reach the same uplink batch without extending the first byte's idle budget. */
  #idleDelay(): number {
    const window = this.#idleWindow;
    if (window === undefined) return this.#idleWindowMs;
    const now = this.#now();
    if (window.deadline <= now) window.deadline = now + this.#idleWindowMs;
    return window.deadline - now;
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
    while (!this.#closed && this.#buffered >= this.#maxBytes) {
      this.#clearTimer();
      // oxlint-disable-next-line no-await-in-loop -- preserves strict byte order and serial backpressure
      await this.#deliver(this.#take(this.#maxBytes));
    }
  }

  async #drainAll(): Promise<void> {
    while (!this.#closed && this.#buffered > 0) {
      // oxlint-disable-next-line no-await-in-loop -- preserves strict byte order and serial backpressure
      await this.#deliver(this.#take(this.#maxBytes));
    }
  }

  async #onTimer(): Promise<void> {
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
    while (this.#inFlight !== undefined) {
      const pending = this.#inFlight;
      // oxlint-disable-next-line no-await-in-loop -- waits until any chained in-flight delivery finishes
      await (swallow ? pending.catch(() => undefined) : pending);
    }
  }

  #deliver(bytes: Uint8Array, output = this.#holdsOutput): Promise<void> {
    if (output) this.#lastSentAt = this.#now();
    else this.#lastAnswerAt = this.#now();
    if (this.#buffered === 0) this.#holdsOutput = false;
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
    this.#idleTimer = false;
    if (this.#timer === undefined) return;
    this.#cancel(this.#timer);
    this.#timer = undefined;
  }
}
