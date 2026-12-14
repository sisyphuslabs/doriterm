import type { StorageLike } from "../storage/guarded.ts";

/** When this install's first run began, as epoch ms: written by the first onboarding step queued with consent. */
export const ONBOARDING_CLOCK_KEY = "doriface.telemetry.onboarding.v1";

/**
 * The clock `omo.elapsed_s` reads. Nothing is stamped before consent: the first onboarding step that is queued starts
 * it, so that step reports 0 and every later one the seconds since. A step consent kept out starts nothing, and turning
 * usage analytics off forgets the stamp with the rest of this install's usage data.
 */
export class OnboardingClock {
  readonly #storage: StorageLike;
  readonly #now: () => number;

  constructor(storage: StorageLike, now: () => number = Date.now) {
    this.#storage = storage;
    this.#now = now;
  }

  /** Seconds since the clock started, or 0 for the step that would start it. */
  elapsedS(): number {
    const began = this.#began();
    return began === undefined ? 0 : Math.max(0, (this.#now() - began) / 1_000);
  }

  /** A step went out: the first one starts the clock at the moment it was asked for. */
  stepQueued(askedAt: number): void {
    if (this.#began() === undefined) this.#storage.setItem(ONBOARDING_CLOCK_KEY, String(askedAt));
  }

  clear(): void {
    this.#storage.removeItem(ONBOARDING_CLOCK_KEY);
  }

  #began(): number | undefined {
    const raw = Number(this.#storage.getItem(ONBOARDING_CLOCK_KEY) ?? Number.NaN);
    return Number.isFinite(raw) ? raw : undefined;
  }
}
