import type { OutputPacer } from "./output-pacer.ts";

// A quarter of the core's 256 KiB window. Even a paused page can leave a partial step outstanding (#560).
export const MANUAL_CREDIT_STEP_BYTES = 64 * 1024;
// Match the automatic credit path. A gap between two host output batches can exceed 100 ms (#2398).
const QUIET_MS = 1_000;

export class CreditCoalescer {
  #pending = 0;
  #quiet: ReturnType<typeof setTimeout> | undefined;
  readonly #flush: (bytes: number) => void;
  readonly #step: number;

  constructor(flush: (bytes: number) => void, step = MANUAL_CREDIT_STEP_BYTES) {
    this.#flush = flush;
    this.#step = step;
  }

  watch(pacer: Pick<OutputPacer, "busy" | "onWrite">): () => void {
    const stop = pacer.onWrite(() => {
      clearTimeout(this.#quiet);
      if (this.#pending === 0 || pacer.busy) return;
      // A new draw may be queued while frames are paused. In that case the next drain starts a fresh
      // quiet window. Never ask for an animation frame just to return credit (#3606, #3609).
      this.#quiet = setTimeout(() => {
        this.#quiet = undefined;
        if (!pacer.busy) this.flush();
      }, QUIET_MS);
    });
    return () => {
      stop();
      this.discard();
    };
  }

  add(bytes: number): void {
    if (bytes <= 0) return;
    this.#pending += bytes;
    if (this.#pending >= this.#step) this.flush();
  }

  flush(): void {
    const bytes = this.#pending;
    this.discard();
    if (bytes > 0) this.#flush(bytes);
  }

  discard(): void {
    clearTimeout(this.#quiet);
    this.#quiet = undefined;
    this.#pending = 0;
  }
}
