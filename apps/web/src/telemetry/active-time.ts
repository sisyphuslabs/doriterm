import { untilNextUtcDay } from "./usage-day.ts";

/** Credits `ms` of foreground time to the UTC day of `at`. */
export type CreditTime = (ms: number, at: number) => void;

/**
 * Times the stretches the app is in the foreground with a live session (`omo.active_minutes`). A stretch is credited as
 * it ends, and at each checkpoint (the day turning), split at UTC midnight so each day gets its own part.
 */
export class ActiveTime {
  readonly #credit: CreditTime;
  readonly #now: () => number;
  #since: number | null = null;

  constructor(credit: CreditTime, now: () => number = Date.now) {
    this.#credit = credit;
    this.#now = now;
  }

  /** The app is (or is no longer) in the foreground with a live session. */
  set(active: boolean): void {
    if (active === (this.#since !== null)) return;
    if (active) this.#since = this.#now();
    else this.checkpoint(false);
  }

  /** Credits the stretch so far; it goes on from now unless `goOn` is false. */
  checkpoint(goOn = true): void {
    const since = this.#since;
    if (since === null) return;
    const now = this.#now();
    const midnight = since + untilNextUtcDay(since);
    if (now > midnight) {
      this.#credit(midnight - since, since);
      this.#credit(now - midnight, now);
    } else if (now > since) {
      this.#credit(now - since, since);
    }
    this.#since = goOn ? now : null;
  }
}
