/**
 * Coalesces rendered byte credits on manual-credit terminal streams (`autoCredit: false`, #560) before calling
 * `TerminalStream.consumed()`, matching `packages/client/src/credit-return.ts`'s 64 KiB step (#2729, doriface-relay#85).
 *
 * Uses neither timers nor extra `requestAnimationFrame` callbacks:
 * - While `OutputPacer` has more queued output (a flood or burst), credits accumulate and flush synchronously once the
 *   64 KiB step is reached (0 delayed credits if frames pause, #560).
 * - Once `OutputPacer` drains its queue (`!pacer.pending`), the caller flushes any remaining tail synchronously at the
 *   end of that draw frame (0 idle frame callbacks for `idle-cost.e2e.ts` and 0 hidden-tab credit stalls).
 */
export const MANUAL_CREDIT_STEP_BYTES = 64 * 1024;

export class CreditCoalescer {
  #pending = 0;
  readonly #flush: (bytes: number) => void;
  readonly #step: number;

  constructor(flush: (bytes: number) => void, step = MANUAL_CREDIT_STEP_BYTES) {
    this.#flush = flush;
    this.#step = step;
  }

  add(bytes: number): void {
    if (bytes <= 0) return;
    this.#pending += bytes;
    if (this.#pending >= this.#step) this.flush();
  }

  flush(): void {
    const bytes = this.#pending;
    this.#pending = 0;
    if (bytes > 0) this.#flush(bytes);
  }

  discard(): void {
    this.#pending = 0;
  }
}
