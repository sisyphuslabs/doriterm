/** Connections to the hosted relay, counted before one is opened, over the last minute and for all programs together. */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const MINUTE_MS = 60_000;

export class Budget {
  readonly #limit: number;
  readonly #host: string;
  #opened: number[] = [];
  total = 0;
  most = 0;
  stopped: string | undefined;

  constructor(host: string, limit: number) {
    this.#host = host;
    this.#limit = limit;
  }

  counts(host: string): boolean {
    return host === this.#host;
  }

  used(now = Date.now()): number {
    const shared = process.env["COUNT_FILE"];
    if (shared !== undefined)
      this.#opened = (existsSync(shared) ? readFileSync(shared, "utf8") : "").split("\n").filter(Boolean).map(Number);
    this.#opened = this.#opened.filter((at) => at > now - MINUTE_MS);
    return this.#opened.length;
  }

  /** Counts one connection, waiting for its turn first; false when the check has stopped or nobody wants it any more. */
  async take(wanted: () => boolean): Promise<boolean> {
    while (this.stopped === undefined && this.used() >= this.#limit) {
      if (!wanted()) return false;
      // oxlint-disable-next-line no-await-in-loop -- the wait for the oldest connection to leave the minute
      await Bun.sleep(100);
    }
    if (this.stopped !== undefined || !wanted()) return false;
    this.#opened.push(Date.now());
    const shared = process.env["COUNT_FILE"];
    if (shared !== undefined) appendFileSync(shared, `${Date.now()}\n`);
    this.total += 1;
    this.most = Math.max(this.most, this.#opened.length);
    return true;
  }

  /** Resolves once `room` more connections fit into this minute. */
  async room(room: number): Promise<void> {
    // oxlint-disable-next-line no-await-in-loop, no-unmodified-loop-condition -- as above; `stopped` is set by a run
    while (this.stopped === undefined && this.used() + room > this.#limit) await Bun.sleep(250);
  }
}
