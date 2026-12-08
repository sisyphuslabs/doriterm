import { after, type Clock, nextFrame, type Timer } from "./output-pacer.ts";

export type CreditFrame = (run: () => void) => () => void;

/**
 * Coalesces rendered byte credits on manual-credit terminal streams (`autoCredit: false`, #560) before calling
 * `TerminalStream.consumed()`, matching `packages/client/src/credit-return.ts` (#2729, doriface-relay#85).
 *
 * Bytes are added only after `OutputPacer` writes them to the terminal, preserving manual backpressure while collapsing
 * per-chunk / per-frame `CREDIT` frames into 64 KiB steps (1/4 of hc's 256 KiB window) or one 100 ms quiet flush.
 *
 * On a visible page the quiet flush rides `requestAnimationFrame` rather than `setTimeout`: once animation frames
 * stop (a paused renderer or #560's frame-freeze contract), no delayed credit fires while nothing is drawing. Hidden
 * tabs (where `OutputPacer` drains on `HIDDEN_DRAIN_MS` without `rAF`) fall back to the timer.
 */
export const MANUAL_CREDIT_STEP_BYTES = 64 * 1024;
export const MANUAL_CREDIT_QUIET_MS = 100;

export interface CreditCoalescerOptions {
  readonly step?: number;
  readonly quietMs?: number;
  readonly frame?: CreditFrame;
  readonly now?: Clock;
  readonly after?: Timer;
  readonly hidden?: () => boolean;
}

const defaultHidden = (): boolean => typeof document !== "undefined" && document.hidden;
const defaultNow: Clock = () => performance.now();

export class CreditCoalescer {
  #pending = 0;
  #since = 0;
  #cancel: (() => void) | null = null;
  readonly #flush: (bytes: number) => void;
  readonly #step: number;
  readonly #quietMs: number;
  readonly #frame: CreditFrame;
  readonly #now: Clock;
  readonly #after: Timer;
  readonly #hidden: () => boolean;

  constructor(flush: (bytes: number) => void, options: CreditCoalescerOptions = {}) {
    this.#flush = flush;
    this.#step = options.step ?? MANUAL_CREDIT_STEP_BYTES;
    this.#quietMs = options.quietMs ?? MANUAL_CREDIT_QUIET_MS;
    this.#frame = options.frame ?? nextFrame;
    this.#now = options.now ?? defaultNow;
    this.#after = options.after ?? after;
    this.#hidden = options.hidden ?? defaultHidden;
  }

  add(bytes: number): void {
    if (bytes <= 0) return;
    this.#pending += bytes;
    if (this.#pending >= this.#step) {
      this.#send();
      return;
    }
    if (this.#cancel === null) {
      this.#since = this.#now();
      this.#schedule();
    }
  }

  discard(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#pending = 0;
    this.#since = 0;
  }

  #schedule(): void {
    if (this.#hidden()) {
      const remaining = Math.max(0, this.#quietMs - (this.#now() - this.#since));
      this.#cancel = this.#after(() => this.#send(), remaining);
      return;
    }
    this.#cancel = this.#frame(() => {
      this.#cancel = null;
      if (this.#pending <= 0) return;
      if (this.#now() - this.#since >= this.#quietMs) {
        this.#send();
        return;
      }
      this.#schedule();
    });
  }

  #send(): void {
    const bytes = this.#pending;
    this.discard();
    if (bytes > 0) this.#flush(bytes);
  }
}
