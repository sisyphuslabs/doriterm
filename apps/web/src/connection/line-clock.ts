import { ageMs, type Moment, momentNow } from "./moment.ts";

/** How often the clock looks at itself while it runs. */
const LOOK_EVERY_MS = 1_000;
/** The most one look can add: what lies further back is time in which the page did not run. */
const SEEN_MS = 2_000;

/**
 * How long a line has kept the page waiting: the one measure of whether input was late (#5286). It runs only while a
 * question to the core is out, so nothing that happens in the page before the question counts: a timer the browser held
 * back, or the wait for its turn. It counts only time in which the page is seen to run, by its timers or by the frames it
 * draws, since a browser can hold back the timers alone: neither a busy main thread nor a sleep of the computer counts.
 * Every answer says that the line moves, so a slow one is told from one that stands still by that alone, whatever is on
 * its way. Only a file gives no such sign: the clock stands while one is being sent.
 */
export class LineClock {
  readonly #uploading: () => boolean;
  readonly #looks: (() => void) | undefined;
  #ms = 0;
  /** What it had counted when the line last moved. */
  #movedAt = 0;
  #out = 0;
  #looked: Moment = momentNow();
  #lost = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #drawing = false;

  /** `looks`: told at every look, for whoever has to know that a line stands still before it answers. */
  constructor(uploading: () => boolean, looks?: () => void) {
    this.#uploading = uploading;
    this.#looks = looks;
  }

  /** What it has counted so far. */
  get ms(): number {
    this.#look();
    return this.#ms;
  }

  /** How long the line has stood still now for something written when the clock said `from`. */
  stoodStill(from: number): number {
    return this.ms - Math.max(from, this.#movedAt);
  }

  /** A question went out. */
  asked(): void {
    this.#look();
    this.#out += 1;
    this.#run();
  }

  /** A question has its answer: the line moves. */
  answered(): void {
    this.failed();
    this.#movedAt = this.#ms;
  }

  /** A question will get no answer. */
  failed(): void {
    this.#look();
    this.#out -= 1;
  }

  /** The line is gone: what was on it came by now or not at all. */
  stop(): void {
    this.#look();
    this.#lost = true;
  }

  /** The session goes on over a new line: a question that was out waits for its answer there. */
  goOn(): void {
    this.#look();
    this.#lost = false;
    this.#run();
  }

  get #runs(): boolean {
    return this.#out > 0 && !this.#lost;
  }

  #run(): void {
    clearTimeout(this.#timer);
    if (!this.#runs) return;
    this.#timer = setTimeout(() => {
      this.#look();
      this.#run();
      this.#looks?.();
    }, LOOK_EVERY_MS);
    if (!this.#drawing) this.#draw();
  }

  /** Looks at every frame as well. */
  #draw(): void {
    this.#drawing = this.#runs && typeof requestAnimationFrame === "function";
    if (this.#drawing)
      requestAnimationFrame(() => {
        this.#look();
        this.#draw();
        this.#looks?.();
      });
  }

  #look(): void {
    if (this.#runs && !this.#uploading()) this.#ms += Math.min(ageMs(this.#looked), SEEN_MS);
    this.#looked = momentNow();
  }
}
