import type { HcConnection } from "@doriface/client";
import { HOST_CLOCK_DOC, type HostClock as ClockValue } from "@doriface/protocol";
import { saysNoLine } from "./input-answers.ts";
import { ageMs, type Moment, momentNow, sleptSince } from "./moment.ts";

/** While the person types, the clock is read again after this long. */
const REFRESH_MS = 60_000;
/** After an answer that took longer than this, it is read again sooner. */
const SLOW_WAY_MS = 1_000;
const HASTE_MS = 5_000;
/** How long an answer is used at most: two clocks drift apart by a few seconds a day. */
const GOOD_FOR_MS = 6 * 3_600_000;
/** How far two clocks can drift apart, in ms for each ms. */
const DRIFT = 1e-4;
/** Keys less than this apart belong together: the host may judge them by how far apart they were pressed (#5328). */
const TOGETHER_MS = 1_000;
/** Without an answer for this long another question goes out: the first may be on a line that is gone. */
const ASK_AGAIN_MS = 10_000;
/** How long after a question that failed with its line the next one goes out. */
const AGAIN_AFTER_MS = 1_000;
/** The host's clock may move in steps of a second (contract v1.15). */
const STEP_MS = 1_000;
/** From this age on the page has always warned about a key it slept with, whatever the host. */
const WARNED_FROM_MS = 45_000;
/** A line silent for longer is given up long before. */
const ANSWER_WITHIN_MS = 120_000;

interface Answer {
  readonly core: string;
  /** The host's time minus this page's `performance.now()`, too small by up to the answer's way: a key looks older. */
  readonly ahead: number;
  /** How far `ahead` can be too small. */
  readonly wayMs: number;
  readonly at: Moment;
}

/** What a mark needs from the clock of the host its terminal runs behind. */
export interface HostTime {
  readonly core: string;
  readonly of: (moment: Moment) => number;
}

function clockIn(value: unknown): Pick<ClockValue, "core" | "now"> | null {
  if (typeof value !== "object" || value === null) return null;
  const core: unknown = Reflect.get(value, "core");
  const now: unknown = Reflect.get(value, "now");
  return typeof core === "string" && core !== "" && typeof now === "number" ? { core, now } : null;
}

/**
 * The clock of one machine's host over one connection (contract v1.15), asked for by whoever is about to mark input. The
 * host answers it itself, so it says nothing of what the core has.
 */
export class HostClock {
  readonly #ask: () => Promise<unknown>;
  readonly #answered: () => void;
  /** Null: the host said that it has none. */
  #answer: Answer | null | undefined;
  /** A better answer than `#answer`, taken over at the next pause in the typing. */
  #better: Answer | undefined;
  #usedAt = Number.NEGATIVE_INFINITY;
  #askedAt = Number.NEGATIVE_INFINITY;
  /** The last answer that came, used or not. */
  #heard: Answer | undefined;
  /** When it was last heard that this clock had stood still while the page did not run either. */
  #stoodUntil: Moment | undefined;
  #waiting: (() => void)[] = [];
  /** The question asked last, while it is out. */
  #question: { readonly at: Moment; readonly again: ReturnType<typeof setTimeout> } | undefined;

  /** `ask` reads the clock's document and gives its value. `answered`: read {@link time} again, and ask if it is unknown. */
  constructor(ask: () => Promise<unknown>, answered: () => void) {
    this.#ask = ask;
    this.#answered = answered;
  }

  /** Null: this host has no clock. Undefined: not known now, or no longer; {@link ask}, and input waits for it. */
  get time(): HostTime | null | undefined {
    if (this.#better !== undefined && performance.now() - this.#usedAt > TOGETHER_MS) this.#set(this.#better);
    const answer = this.#answer;
    if (answer === undefined || answer === null) return answer;
    if (sleptSince(answer.at) || ageMs(answer.at) > GOOD_FOR_MS) return undefined;
    const { core, ahead } = answer;
    // Through the key's age, not its own time: the computer may have slept since the key.
    return {
      core,
      of: (moment) => {
        this.#usedAt = performance.now();
        return this.#usedAt + ahead - ageMs(moment);
      },
    };
  }

  /** Asks unless a question is out. A question from before the computer slept is given up: its answer has no known way. */
  ask(): void {
    if (this.#question !== undefined && !sleptSince(this.#question.at)) return;
    this.stop();
    const question = { at: momentNow(), again: setTimeout(() => this.#askAgain(), ASK_AGAIN_MS) };
    this.#question = question;
    this.#askedAt = question.at.ticks;
    const over = (): boolean => {
      if (this.#question !== question) return true;
      this.stop();
      return false;
    };
    void this.#ask().then(
      (value) => {
        if (over()) return;
        if (sleptSince(question.at)) return this.ask();
        this.#take(clockIn(value), question.at);
        return this.#tell();
      },
      (error) => {
        if (over()) return;
        // Whoever waits asks again. Nothing else would make them: the line may have come back within milliseconds.
        if (saysNoLine(error)) return void setTimeout(this.#answered, AGAIN_AFTER_MS);
        this.#set(null);
        return this.#tell();
      },
    );
  }

  /** The person goes on typing: reads the clock again now and then. */
  refresh(): void {
    if (!this.#answer) return;
    // An answer that took long makes every key look that much older: a better one is wanted soon.
    const every = (this.#better ?? this.#answer).wayMs > SLOW_WAY_MS ? HASTE_MS : REFRESH_MS;
    if (performance.now() - this.#askedAt >= every) this.ask();
  }

  /**
   * The line stood still: the host's computer may have been suspended, and its clock with it. Reads it again if it has
   * one. `trust`: input goes by the old time until then; without it, input waits for the answer.
   */
  recheck(trust: boolean): void {
    if (!this.#answer) return;
    if (!trust) this.forget();
    this.ask();
  }

  /**
   * Whether this clock and the page both stood still for a while since a moment, as on one laptop that sleeps with the
   * host in a virtual machine: then neither knows how old input is that was on its way. Asks, and answers with that. A host
   * without a clock (before contract v1.15) cannot say: only old input counts there.
   */
  async stoodStill(since: Moment): Promise<boolean> {
    if (this.#answer === null) return ageMs(since) >= WARNED_FROM_MS;
    if (this.#heard === undefined) return false;
    const next = Promise.withResolvers<void>();
    this.#waiting.push(next.resolve);
    this.ask();
    await next.promise;
    return this.#stoodUntil !== undefined && this.#stoodUntil.ticks >= since.ticks;
  }

  /**
   * Compares with the answer before. A clock that went on for longer than the page's running one was awake while the page
   * slept, and has judged input rightly, whatever the wall clock was set to.
   */
  #hear(answer: Answer): void {
    const before = this.#heard;
    this.#heard = answer;
    if (before === undefined || before.core !== answer.core) return;
    const [ranMs, passedMs] = [answer.at.ticks - before.at.ticks, ageMs(before.at)];
    const wentOnMs = ranMs + answer.ahead - before.ahead;
    const slackMs = STEP_MS + before.wayMs + answer.wayMs + passedMs * DRIFT;
    if (passedMs - wentOnMs > slackMs && wentOnMs <= ranMs + slackMs) this.#stoodUntil = answer.at;
  }

  /** The host may have been started anew: its time is not known until it answers again. */
  forget(): void {
    this.#set(undefined);
  }

  #tell(): void {
    for (const heard of this.#waiting.splice(0)) heard();
    this.#answered();
  }

  #set(answer: Answer | null | undefined): void {
    this.#answer = answer;
    this.#better = undefined;
  }

  /** Gives up the question that is out; for the end of the connection. */
  stop(): void {
    clearTimeout(this.#question?.again);
    this.#question = undefined;
  }

  #askAgain(): void {
    this.stop();
    this.ask();
  }

  #take(clock: Pick<ClockValue, "core" | "now"> | null, asked: Moment): void {
    if (clock === null) return this.#set(null);
    const at = momentNow();
    const answer = { core: clock.core, ahead: clock.now - at.ticks, wayMs: at.ticks - asked.ticks, at };
    this.#hear(answer);
    const old = this.#better ?? this.#answer;
    if (!old || !this.time || old.core !== clock.core) return this.#set(answer);
    // Even with its whole way on top the new one is behind: the host's clock has stood still, as with a suspended VM.
    if (answer.ahead + answer.wayMs < old.ahead - ageMs(old.at) * DRIFT) return this.#set(answer);
    // Neither can be ahead of the host's time, so the later of the two is nearer to it, and no key turns older by this.
    const drift = ageMs(old.at) * DRIFT;
    const ahead = Math.max(answer.ahead, old.ahead - drift);
    this.#better = { ...answer, ahead, wayMs: Math.min(answer.wayMs, old.wayMs + drift) };
  }
}

type Listener = (connection: HcConnection, machine: string | undefined) => void;

/** The clocks of the hosts each connection reaches: its own and those of the machines it lists, by name. */
export class HostClocks {
  readonly #clocks = new WeakMap<HcConnection, Map<string | undefined, HostClock>>();
  readonly #listeners = new Set<Listener>();

  of(connection: HcConnection, machine: string | undefined): HostClock {
    let clocks = this.#clocks.get(connection);
    if (clocks === undefined) {
      const made = new Map<string | undefined, HostClock>();
      clocks = made;
      this.#clocks.set(connection, made);
      connection.onClose(() => {
        for (const clock of made.values()) clock.stop();
      });
    }
    const known = clocks.get(machine);
    if (known !== undefined) return known;
    const params = machine === undefined ? { name: HOST_CLOCK_DOC } : { name: HOST_CLOCK_DOC, on: machine };
    const clock = new HostClock(
      async () => (await connection.call("doc.get", params, { timeoutMs: ANSWER_WITHIN_MS })).value,
      () => {
        for (const listener of this.#listeners) listener(connection, machine);
      },
    );
    clocks.set(machine, clock);
    return clock;
  }

  /**
   * These machines can be reached over the connection (undefined: its own): asks each the first time. Typed input waits
   * for the answer, so a clock asked only once a terminal shows would keep its first key for a round trip.
   */
  met(connection: HcConnection, machines: readonly (string | undefined)[]): void {
    for (const machine of machines)
      if (this.#clocks.get(connection)?.has(machine) !== true) this.of(connection, machine).ask();
  }

  /** The line to that machine moves again after it stood still, for long enough to make input late or not. */
  movesAgain(connection: HcConnection, machine: string | undefined, long: boolean): void {
    // A line that is only slow stands still like this at every key, which must not wait each time.
    this.#clocks.get(connection)?.get(machine)?.recheck(!long);
  }

  /** Whether that machine's clock and the page both stood still since a moment ({@link HostClock.stoodStill}). */
  async stoodStill(connection: HcConnection, machine: string | undefined, since: Moment): Promise<boolean> {
    return (await this.#clocks.get(connection)?.get(machine)?.stoodStill(since)) === true;
  }

  /** The connection goes on over a new line. What was typed meanwhile waits for an answer there anyway. */
  carriedOn(connection: HcConnection): void {
    for (const clock of this.#clocks.get(connection)?.values() ?? []) clock.recheck(false);
  }

  /** Tells when a clock's {@link HostClock.time} was read. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** The app's one set of clocks. */
export const hostClocks = new HostClocks();
