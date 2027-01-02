import { HcRpcError } from "@doriface/protocol";
import { type Booking, soon } from "./ask-soon.ts";
import type { Stood } from "./host-clock.ts";
import { LineClock } from "./line-clock.ts";
import { ageMs, type Moment, momentNow } from "./moment.ts";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/**
 * How long after an answer the next question may go out: a person's typing costs one small call a second at most, and one
 * for each Enter. A line that ran is not left in doubt for that second, with its output on the screen (#5539).
 */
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
/** The line's clock runs on until the page has the answer: by up to this much longer than a key was on its way. */
const ANSWER_TAKES_MS = 1_000;
/** A line that stood still for this long: the computer behind it may have been suspended. */
const STOOD_MS = 2_000;

/** Whether a question failed because a line is gone. Any other error comes from a core that got as far as it. */
export const saysNoLine = (error: unknown): boolean => !(error instanceof HcRpcError) || error.kind === "unavailable";

/** An answer that took this much longer than the line usually does was held up by a break. */
const HELD_UP_MS = 250;
/** What is usual: the quickest of the last few answers, so that a line that got slow for good is soon taken for one. */
const USUAL_ANSWERS = 8;
const USUAL_FOR_MS = 60_000;

/** A key or a paste that went out. */
export interface AskedFor {
  readonly kind: "key" | "paste";
  /** It went in several pieces: an answer from behind it says nothing about the line. */
  readonly large: boolean;
  /** No line stands at the prompt behind it, so nothing can go on with one. */
  readonly blank?: boolean | undefined;
  /** A line runs with it: the question behind it does not wait for its turn. */
  readonly runs?: boolean | undefined;
  /** Its last record in the session. */
  readonly last: number;
  /** Told once for a silence, of the first input that stood in it. */
  readonly late: (nth: number) => void;
}

/** A key without an answer yet. */
interface Unanswered extends Pick<AskedFor, "blank" | "last" | "late"> {
  readonly nth: number;
  readonly written: Moment;
  /** What the line's clock said then. */
  readonly from: number;
  /** How long the line stood still with this key on it. */
  readonly stoodMs: number;
}

/** What the clock of the machine's host has to know, and knows, about the line. */
export interface HostWatch {
  /** The line stood still for a while, and has answered. */
  readonly movesAgain: (long: boolean) => void;
  /** How long the host's clock has stood still since a moment (HostClock.stoodFor). */
  readonly stoodFor: (since: Moment) => Promise<Stood>;
}

/**
 * What became of the questions to a machine. `silent`: none was answered for as long as a key may take.
 * `failed`: one came back unanswered, as when the line to the machine breaks.
 */
export type AnswerNews = "answered" | "silent" | "failed";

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
  readonly #news: (news: AnswerNews) => void;
  /** For the core the page is connected to: all that comes is from it. */
  readonly #own: boolean;
  /** Something came from that core since the last look. */
  #came = false;
  /** Its line's: no other machine's answer says that this one moves. */
  readonly #clock: LineClock;
  #unanswered: Unanswered[] = [];
  /** Keys that arrived and may have come late, until it is known what their host's clock did. */
  #suspects: Unanswered[] = [];
  /** A question is out, and no other goes before its answer. */
  #asking = false;
  /** The next question. */
  #booked: Booking | undefined;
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
  /** The last input that ran a line. */
  #lastRun = 0;
  /** The last input in several pieces written for this machine. */
  #lastLarge = 0;
  /** Smaller pastes without an answer yet. */
  #pastes: { readonly nth: number; readonly from: number }[] = [];
  /** How long the last few answers took. */
  #took: { readonly ms: number; readonly at: Moment }[] = [];
  /** What the clock said when a break was last known to be over, or a question to have failed in one. */
  #brokeAt = 0;
  /** Who waits to hear whether a break held up what was written up to now (cameAlone). */
  readonly #watched = new Set<{ readonly from: number; heldUp: boolean }>();

  /**
   * `ask`: a small call the core answers at once; `queued` when it goes out between the pieces of a large input. `news`:
   * told of its answers and silences. `own`: this is the core the page is connected to. Its silence is only told: nothing
   * more is asked for it, and anything that comes ends it (#5149).
   */
  constructor(
    ask: (queued: boolean) => Promise<unknown>,
    uploading: () => boolean,
    everyKey: boolean,
    host: HostWatch,
    news: (news: AnswerNews) => void,
    own = false,
  ) {
    this.#ask = ask;
    this.#everyKey = everyKey;
    this.#host = host;
    this.#news = news;
    this.#own = own;
    this.#clock = new LineClock(uploading, () => this.#listen());
  }

  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** The first `inputs` inputs are there: an answer said so that was not asked for here. */
  arrivedTo(inputs: number): void {
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
  }

  /** The session's input `nth` went to this machine. */
  wrote(nth: number, { kind, large, blank, runs, last, late }: AskedFor): void {
    this.#last = nth;
    if (runs === true) this.#lastRun = nth;
    if (large) this.#lastLarge = nth;
    else if (kind === "paste") this.#pastes.push({ nth, from: this.#clock.ms });
    if (kind === "key")
      this.#unanswered.push({ nth, blank, last, late, written: momentNow(), from: this.#clock.ms, stoodMs: 0 });
    const booked = this.#booked;
    if (booked === undefined) return this.#book();
    booked.overdue();
    // One that is not due yet waits for its turn; the question behind a line that runs takes its place.
    if (runs !== true || this.#booked !== booked) return;
    booked.cancel();
    this.#book();
  }

  /** Asks between the pieces of a large input: the answers say that the line moves. */
  readonly between = (): void => void this.#question(true);

  /** Asks at once, whatever is out: for whoever must know now whether the machine answers. False if a line ends first. */
  askNow(): Promise<boolean> {
    return this.#question();
  }

  /** Input in several pieces is not known to be there yet. */
  get behindLarge(): boolean {
    return this.#lastLarge > this.#answeredTo;
  }

  /**
   * Asks at once behind the last input, and tells whether that input came to the core by itself: false when what was
   * written in front of it had no answer yet and the line kept them longer than it usually does, so that they can have
   * come in one instant, or when no answer came. Before a first answer nothing is usual.
   */
  async cameAlone(): Promise<boolean> {
    this.#pastes = this.#pastes.filter(({ nth }) => nth > this.#answeredTo);
    const front = [...this.#unanswered.filter(({ blank }) => blank !== true), ...this.#pastes]
      .filter(({ nth }) => nth < this.#last)
      .map(({ from }) => from);
    if (front.length === 0) return this.#question();
    const watched = { from: Math.max(Math.min(...front), this.#brokeAt), heldUp: false };
    this.#watched.add(watched);
    const answered = await this.#question();
    this.#watched.delete(watched);
    return answered && !watched.heldUp;
  }

  /** The line under the session is gone. */
  lineLost(): void {
    this.#clock.stop();
    for (const watched of this.#watched) watched.heldUp = true;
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
    this.#brokeAt = this.#clock.ms;
  }

  /** Something came from the page's core, an echo perhaps: a question the browser's timers have held back goes out. */
  heard(): void {
    this.#came = true;
    this.#booked?.overdue();
  }

  /**
   * Books the next question, for whatever has none yet: right behind the keys, and a second after the last answer unless
   * a line ran since.
   */
  #book(): void {
    if (this.#asking || this.#last <= this.#answeredTo) return;
    const ran = this.#lastRun > this.#answeredTo;
    const paceMs = this.#answeredAt === undefined || ran ? 0 : ASK_EVERY_MS - ageMs(this.#answeredAt);
    let asked = false;
    const booking = soon(
      () => {
        asked = true;
        this.#booked = undefined;
        void this.#paced();
      },
      Math.max(ASK_AFTER_MS, paceMs),
    );
    if (!asked) this.#booked = booking;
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
    const asked = momentNow();
    this.#clock.asked();
    if (this.#out === 0) this.#waitsFrom = this.#clock.ms;
    this.#out += 1;
    try {
      await this.#ask(queued);
    } catch (error) {
      if (saysNoLine(error)) {
        this.#out -= 1;
        this.#clock.failed();
        this.#brokeAt = this.#clock.ms;
        this.#news("failed");
        return false;
      }
      // Any other error is an answer: the core got as far as the question.
    }
    this.#out -= 1;
    this.#judge();
    this.#took = [...this.#took.filter(({ at }) => ageMs(at) < USUAL_FOR_MS), { ms: ageMs(asked), at: asked }];
    this.#took = this.#took.slice(-USUAL_ANSWERS);
    // Since it last moved: this may be the answer to a later question than the first one out.
    const stoodMs = this.#clock.stoodStill(0);
    this.#clock.answered();
    if (stoodMs >= STOOD_MS) this.#host.movesAgain(stoodMs >= KEY_LATE_MS);
    this.arrivedTo(last);
    this.#news("answered");
    this.#tellLate(({ nth }) => nth <= last);
    return true;
  }

  /** Tells of a silence, and asks another machine anew: the first question may be on a line that is gone. */
  #listen(): void {
    if (this.#own && this.#came) this.#waitsFrom = this.#clock.ms;
    this.#came = false;
    if (this.#out === 0 || this.#clock.stoodStill(this.#waitsFrom) < KEY_LATE_MS) return;
    this.#waitsFrom = this.#clock.ms;
    if (!this.#own) void this.askNow();
    this.#news("silent");
  }

  /** Notes how long the line kept the keys, now that it moves or is gone. */
  #judge(): void {
    const usualMs = this.#took.length === 0 ? 0 : Math.min(...this.#took.map(({ ms }) => ms));
    for (const watched of this.#watched)
      if (this.#clock.stoodStill(watched.from) - usualMs > HELD_UP_MS) watched.heldUp = true;
    this.#unanswered = this.#unanswered.map((key) => ({
      ...key,
      stoodMs: Math.max(key.stoodMs, this.#clock.stoodStill(key.from)),
    }));
  }

  /**
   * The keys `there` have reached the core. Those that were on their way for too long may have come late: with the line
   * standing still, or while the page did not run. What the host's clock did meanwhile decides (#settle).
   */
  #tellLate(there: (key: Unanswered) => boolean): void {
    const suspects = this.#unanswered.filter(
      (key) => there(key) && (stoodTooLong(key) || ageMs(key.written) >= KEY_LATE_MS),
    );
    this.#unanswered = this.#unanswered.filter((key) => !there(key));
    const [first] = suspects;
    if (first === undefined) return;
    this.#suspects.push(...suspects);
    void this.#host.stoodFor(first.written).then((stood) => this.#settle(suspects, stood));
  }

  /**
   * A host refuses a key that is too old by its clock, so one that it took came late only by what that clock stood still.
   * Where it says how old the oldest key was that it took, that decides. For a host that does not, a key that would have
   * been too old at the end of the silence had come before it.
   */
  #settle(suspects: readonly Unanswered[], { atMostMs, surely, oldestMs, over }: Stood): void {
    const late = suspects.filter(
      (key) =>
        this.#suspects.includes(key) &&
        // Whether its core has this one is not known either: whoever hears of the end says so (HeldInput.ended).
        !(over === true && !this.arrived(key.nth)) &&
        (oldestMs === undefined
          ? stoodTooLong(key)
            ? key.stoodMs - ANSWER_TAKES_MS <= KEY_LATE_MS + atMostMs
            : surely
          : oldestMs + atMostMs > KEY_LATE_MS),
    );
    this.#suspects = this.#suspects.filter((key) => !suspects.includes(key));
    const told = new Map<AskedFor["late"], number>();
    for (const { late: tell, nth } of late) if (!told.has(tell)) told.set(tell, nth);
    for (const [tell, nth] of told) {
      // Once for a silence: the other keys that stood in it have their answers one by one.
      this.#unanswered = this.#unanswered.filter((key) => key.late !== tell || !stoodTooLong(key));
      this.#suspects = this.#suspects.filter((key) => key.late !== tell);
      tell(nth);
    }
  }
}

/** The line stood still for too long with this key on it. */
const stoodTooLong = ({ stoodMs }: Unanswered): boolean => stoodMs >= KEY_LATE_MS - JUDGE_EARLY_MS;
