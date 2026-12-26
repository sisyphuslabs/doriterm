/** Whether something that comes in pieces has stood still: the arrivals of one line, or of one terminal's input. */
export class Stalls {
  readonly #longerThan: number;
  #last = Number.NEGATIVE_INFINITY;
  /** The latest time without an arrival longer than allowed. An earlier one ended before it and hides nothing from it. */
  #stall: { readonly from: number; readonly to: number } | undefined;

  constructor(longerThan: number) {
    this.#longerThan = longerThan;
  }

  arrived(now: number): void {
    if (now - this.#last > this.#longerThan) this.#stall = { from: this.#last, to: now };
    this.#last = now;
  }

  /** Whether nothing arrived for longer than allowed at some time after `at`. */
  since(at: number): boolean {
    const stall = this.#stall;
    return stall !== undefined && stall.to - Math.max(stall.from, at) > this.#longerThan;
  }
}
