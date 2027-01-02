import { type Schedule, timers } from "../roster/feed.ts";

/** A change is saved this long after it: what comes with it (the rest of a paint) is saved with it. */
export const SETTLE_MS = 1_000;
/** Saves of one thing are at least this far apart, so a busy terminal is not read and sealed every second. */
export const APART_MS = 5_000;

interface SaverDeps {
  readonly schedule?: Schedule;
  readonly now?: () => number;
  /** Runs its argument as the page goes out of view or away; returns the stop. */
  readonly leaving?: (then: () => void) => () => void;
}

function pageLeaving(then: () => void): () => void {
  const hidden = (): void => {
    if (document.visibilityState === "hidden") then();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", then);
  return () => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", then);
  };
}

/** Runs `save` some time after a change, and at once when the page is left. */
export class Saver {
  readonly #save: () => void;
  readonly #schedule: Schedule;
  readonly #now: () => number;
  readonly #stopLeaving: () => void;
  #savedAt = -Infinity;
  #dueAt = Infinity;
  #cancel: (() => void) | null = null;

  constructor(save: () => void, { schedule = timers, now = Date.now, leaving = pageLeaving }: SaverDeps = {}) {
    this.#save = save;
    this.#schedule = schedule;
    this.#now = now;
    this.#stopLeaving = leaving(() => {
      if (this.#cancel !== null) this.#run();
    });
  }

  /** Something that may change all the time did: saves are kept {@link APART_MS} apart. */
  readonly changed = (): void => this.#in(Math.max(SETTLE_MS, this.#savedAt + APART_MS - this.#now()));

  /** Something a reload must not miss changed: saved as soon as it has settled, however recent the last save. */
  readonly changedShape = (): void => this.#in(SETTLE_MS);

  stop(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#stopLeaving();
  }

  #in(ms: number): void {
    const dueAt = this.#now() + ms;
    if (this.#cancel !== null && this.#dueAt <= dueAt) return;
    this.#cancel?.();
    this.#dueAt = dueAt;
    this.#cancel = this.#schedule(() => this.#run(), ms);
  }

  #run(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#savedAt = this.#now();
    this.#save();
  }
}
