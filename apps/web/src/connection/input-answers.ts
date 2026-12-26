import { HcRpcError } from "@doriface/protocol";
import { LineClock } from "./line-clock.ts";
import { ageMs, type Moment, momentNow } from "./moment.ts";
import { pageHidden } from "./visibility-watch.ts";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** How long after an answer the next question may go out: a person's typing costs one small call a second at most. */
const ASK_EVERY_MS = 1_000;
/**
 * How long after a key the question goes out. The host sends the first output at once and bundles what follows for 16 ms:
 * asked right behind the key, the answer would go first and its echo wait.
 */
const ASK_AFTER_MS = 8;

/**
 * How much sooner than KEY_LATE_MS a key counts as late here: its wait in the page and the clock's looks are not in what
 * the line's clock says. Better one word too many than a late key that nobody is told of.
 */
const JUDGE_EARLY_MS = 1_000;
/** A line that stood still for this long: the computer behind it may have been suspended. */
const STOOD_MS = 2_000;

/** Whether a question failed because a line is gone. Any other error comes from a core that got as far as it. */
export const saysNoLine = (error: unknown): boolean => !(error instanceof HcRpcError) || error.kind === "unavailable";

/** A key or a paste that went out. */
export interface AskedFor {
  readonly kind: "key" | "paste";
  /** Its last record in the session. */
  readonly last: number;
  /** Told once for a silence, of the first input that stood in it. */
  readonly late: (nth: number) => void;
}

/** A key without an answer yet. */
interface Unanswered extends Pick<AskedFor, "last" | "late"> {
  readonly nth: number;
  readonly written: Moment;
  /** What the line's clock said then. */
  readonly from: number;
  /** The line stood still for too long with this key on it. */
  readonly tooLong: boolean;
}

/** What the clock of the machine's host has to know, and knows, about the line. */
export interface HostWatch {
  /** The line stood still for a while, and has answered. */
  readonly movesAgain: (long: boolean) => void;
  /** Whether the host's clock and the page both stood still since a moment (HostClock.stoodStill). */
  readonly stoodStill: (since: Moment) => Promise<boolean>;
}

/**
 * What became of the questions to another machine. `silent`: none was answered for as long as a key may take.
 * `failed`: one came back unanswered, as when the line to the machine breaks.
 */
export type AnswerNews = "answered" | "silent" | "failed";

/**
 * Runs `ask` after `ms`, or at once when the page is hidden or gets hidden before: a browser holds a hidden page's timers
 * back, for a minute and more, and nobody looks at an echo there that the answer could get in the way of. It can hold back
 * those of a page in use as well, so an overdue `ask` runs with the next frame the page draws, or when the answer is called.
 */
function soon(ask: () => void, ms: number): () => void {
  if (pageHidden()) {
    ask();
    return () => undefined;
  }
  const from = momentNow();
  const page = globalThis.document as Document | undefined;
  let ran = false;
  const now = (): void => {
    ran = true;
    clearTimeout(timer);
    page?.removeEventListener("visibilitychange", now);
    ask();
  };
  const timer = setTimeout(now, ms);
  page?.addEventListener("visibilitychange", now);
  const overdue = (): void => {
    if (!ran && ageMs(from) >= ms) now();
  };
  const drawn = (): void => {
    overdue();
    if (!ran) requestAnimationFrame(drawn);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(drawn);
  return overdue;
}

/**
 * Which of the keys and pastes written for one machine's core are known to have reached it, and which came late: it is
 * asked something right behind them and gets both in that order. Any other sign of it would not do, since a program that
 * prints gives them all the time.
 */
export class InputAnswers {
  readonly #ask: (queued: boolean) => Promise<unknown>;
  /** Ask behind every key without waiting for the last answer. */
  readonly #everyKey: boolean;
  readonly #host: HostWatch;
  readonly #news: ((news: AnswerNews) => void) | undefined;
  /** Its line's: no other machine's answer says that this one moves. */
  readonly #clock: LineClock;
  #unanswered: Unanswered[] = [];
  /** A question is out, and no other goes before its answer. */
  #asking = false;
  /** A question is booked: asks when it is overdue. */
  #booked: (() => void) | undefined;
  /** When the last answer came. */
  #answeredAt: Moment | undefined;
  /** Questions out, and what the clock said when the first of them went, or when silence was last told. */
  #out = 0;
  #waitsFrom = 0;
  /**
   * The last input written for this machine, and up to which an answer has shown them to be there. Counted, not timed: a
   * browser's clock can give a key and the question before it the same time.
   */
  #last = 0;
  #answeredTo = 0;

  /**
   * `ask`: a small call the core answers at once; `queued` when it goes out between the pieces of a large input. `news`:
   * told of another machine's answers and silences.
   */
  constructor(
    ask: (queued: boolean) => Promise<unknown>,
    uploading: () => boolean,
    everyKey: boolean,
    host: HostWatch,
    news?: (news: AnswerNews) => void,
  ) {
    this.#ask = ask;
    this.#everyKey = everyKey;
    this.#host = host;
    this.#news = news;
    this.#clock = new LineClock(uploading, news === undefined ? undefined : () => this.#listen());
  }

  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** The first `inputs` inputs are there: an answer said so that was not asked for here. */
  arrivedTo(inputs: number): void {
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
  }

  /** The session's input `nth` went to this machine. */
  wrote(nth: number, { kind, last, late }: AskedFor): void {
    this.#last = nth;
    if (kind === "key")
      this.#unanswered.push({ nth, last, late, written: momentNow(), from: this.#clock.ms, tooLong: false });
    if (this.#booked === undefined) this.#book();
    else this.#booked();
  }

  /** Asks between the pieces of a large input: the answers say that the line moves. */
  readonly between = (): void => void this.#question(true);

  /** Asks at once, whatever is out: for whoever must know now whether the machine answers. False if a line ends first. */
  askNow(): Promise<boolean> {
    return this.#question();
  }

  /** The line under the session is gone. */
  lineLost(): void {
    this.#clock.stop();
  }

  /** The host has the records before `received`: they came before the line was lost. */
  hostHas(received: number): void {
    this.#judge();
    this.#tellLate(({ last }) => last < received);
  }

  /** The session has ended, and that was told. */
  ended(): void {
    this.#unanswered = [];
  }

  /** The session is carried on over a new line. */
  lineBack(): void {
    this.#clock.goOn();
    this.#waitsFrom = this.#clock.ms;
  }

  /** Something came from the page's core, an echo perhaps: a question the browser's timers have held back goes out. */
  heard(): void {
    this.#booked?.();
  }

  /** Books the next question, for whatever has none yet: right behind the keys, and a second after the last answer. */
  #book(): void {
    if (this.#asking || this.#last <= this.#answeredTo) return;
    const paceMs = this.#answeredAt === undefined ? 0 : ASK_EVERY_MS - ageMs(this.#answeredAt);
    let asked = false;
    const overdue = soon(
      () => {
        asked = true;
        this.#booked = undefined;
        void this.#paced();
      },
      Math.max(ASK_AFTER_MS, paceMs),
    );
    if (!asked) this.#booked = overdue;
  }

  /** The question behind the input: one at a time, but behind every key where nothing says afterwards what arrived. */
  async #paced(): Promise<void> {
    this.#asking = !this.#everyKey;
    const answered = await this.#question();
    this.#asking = false;
    if (!answered || this.#everyKey) return;
    this.#answeredAt = momentNow();
    this.#book();
  }

  /** Asks once. False when a line ends first: whoever closes it says then what became of the keys. */
  async #question(queued = false): Promise<boolean> {
    const last = this.#last;
    this.#clock.asked();
    if (this.#out === 0) this.#waitsFrom = this.#clock.ms;
    this.#out += 1;
    try {
      await this.#ask(queued);
    } catch (error) {
      if (saysNoLine(error)) {
        this.#out -= 1;
        this.#clock.failed();
        this.#news?.("failed");
        return false;
      }
      // Any other error is an answer: the core got as far as the question.
    }
    this.#out -= 1;
    this.#judge();
    // Since it last moved: this may be the answer to a later question than the first one out.
    const stoodMs = this.#clock.stoodStill(0);
    this.#clock.answered();
    if (stoodMs >= STOOD_MS) this.#host.movesAgain(stoodMs >= KEY_LATE_MS);
    this.arrivedTo(last);
    this.#news?.("answered");
    this.#tellLate(({ nth }) => nth <= last);
    return true;
  }

  /** Asks anew when nothing was answered for too long: the first question may be on a line that is gone. */
  #listen(): void {
    if (this.#out === 0 || this.#clock.stoodStill(this.#waitsFrom) < KEY_LATE_MS) return;
    this.#waitsFrom = this.#clock.ms;
    void this.askNow();
    this.#news?.("silent");
  }

  /** Marks the keys that were on the line while it stood still for too long. */
  #judge(): void {
    this.#unanswered = this.#unanswered.map((key) => ({
      ...key,
      tooLong: key.tooLong || this.#clock.stoodStill(key.from) >= KEY_LATE_MS - JUDGE_EARLY_MS,
    }));
  }

  /** The keys `there` have reached the core: a terminal with one that was on its way too long is told, once. */
  #tellLate(there: (key: Unanswered) => boolean): void {
    const arrived = this.#unanswered.filter(there);
    this.#unanswered = this.#unanswered.filter((key) => !there(key));
    const told = new Map<AskedFor["late"], number>();
    for (const { tooLong, late, nth } of arrived) if (tooLong && !told.has(late)) told.set(late, nth);
    // Once for a silence: the other keys that stood in it have their answers one by one.
    this.#unanswered = this.#unanswered.filter(({ tooLong, late }) => !tooLong || !told.has(late));
    for (const [tell, nth] of told) tell(nth);
    // Longer on its way than the line stood still: the page did not run meanwhile. If the host's clock did not either, as on
    // one computer that slept, nobody has judged it.
    for (const { late, nth, written } of arrived)
      if (!told.has(late) && ageMs(written) >= KEY_LATE_MS) {
        told.set(late, nth);
        void this.#host.stoodStill(written).then((stood) => stood && late(nth));
      }
  }
}
