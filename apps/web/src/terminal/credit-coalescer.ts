import { after, type Timer } from "./output-pacer.ts";

/**
 * Coalesces rendered byte credits on manual-credit terminal streams (`autoCredit: false`, #560) before calling
 * `TerminalStream.consumed()`, matching `packages/client/src/credit-return.ts` (#2729, doriface-relay#85).
 *
 * Bytes are added only after `OutputPacer` writes them to the terminal, preserving manual backpressure while collapsing
 * per-chunk / per-frame `CREDIT` frames into 64 KiB steps (1/4 of hc's 256 KiB window) or one 100 ms quiet flush.
 */
export const MANUAL_CREDIT_STEP_BYTES = 64 * 1024;
export const MANUAL_CREDIT_QUIET_MS = 100;

export interface CreditCoalescerOptions {
  readonly step?: number;
  readonly quietMs?: number;
  readonly after?: Timer;
}

export class CreditCoalescer {
  #pending = 0;
  #cancel: (() => void) | null = null;
  readonly #flush: (bytes: number) => void;
  readonly #step: number;
  readonly #quietMs: number;
  readonly #after: Timer;

  constructor(flush: (bytes: number) => void, options: CreditCoalescerOptions = {}) {
    this.#flush = flush;
    this.#step = options.step ?? MANUAL_CREDIT_STEP_BYTES;
    this.#quietMs = options.quietMs ?? MANUAL_CREDIT_QUIET_MS;
    this.#after = options.after ?? after;
  }

  add(bytes: number): void {
    if (bytes <= 0) return;
    this.#pending += bytes;
    if (this.#pending >= this.#step) {
      this.#send();
      return;
    }
    this.#cancel ??= this.#after(() => this.#send(), this.#quietMs);
  }

  discard(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#pending = 0;
  }

  #send(): void {
    const bytes = this.#pending;
    this.discard();
    if (bytes > 0) this.#flush(bytes);
  }
}
