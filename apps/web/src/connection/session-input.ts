import type { HcConnection } from "@doriface/client";
import { type AnswerNews, type HostWatch, InputAnswers, KEY_LATE_MS } from "./input-answers.ts";
import { ageMs, type Moment } from "./moment.ts";
import { NOT_KNOWN } from "./host-clock.ts";

/** For a session whose hosts' clocks nobody watches. */
const NO_CLOCK: HostWatch = { movesAgain: () => undefined, stoodFor: () => Promise.resolve(NOT_KNOWN) };
/** More inputs than can be on their way: a session keeps 1 MiB of records, and one is never smaller than 50 bytes. */
const KEPT = 20_000;

/**
 * What an input is. A `key` is anything the person types: keys, the phone's keys and message field, dictation, an input
 * method's text. A `paste` may arrive late (#5183). A `pointer` is a mouse report the renderer writes for a program that
 * asked for them, an `answer` the terminal's own reply to a program: neither is told when it is not sent.
 */
export type InputKind = "key" | "paste" | "pointer" | "answer";

/** One input written into a session: the records it went out in, when its key was pressed, and whom to tell. */
interface Written {
  readonly first: number;
  readonly last: number;
  readonly kind: InputKind;
  /** The keystroke, or when it was pasted. */
  readonly at: Moment;
  /** Whether a line was half-typed in that terminal before it. */
  readonly lineBegun: boolean;
  readonly notSent: InputNotices["notSent"];
}

/** Whom to tell about input typed into one terminal. */
export interface InputNotices {
  /** The host never got it, and will not. `lineBegun`: it got the start of the line that this went on with. */
  readonly notSent: (lineBegun: boolean) => void;
  /** It reached the terminal, but too late: the line stalled and went on by itself, so nothing could hold it back. */
  readonly late: (nth: number) => void;
}

/**
 * What the person typed into one session, by the records it went out in; never the text. A key written into a line that
 * had gone silent is sent again when the session is carried on, however old it is by then (#5286). The host says first
 * which records it has, so what it lacks is known exactly: with a key among them that is too old, the session ends there,
 * and every input from it on is told as not sent.
 */
export class SessionInput {
  readonly #sent: () => number;
  readonly #ask: (queued: boolean, machine: string | undefined) => Promise<unknown>;
  readonly #uploading: () => boolean;
  readonly #everyKey: boolean;
  readonly #host: ((machine: string | undefined) => HostWatch) | undefined;
  /** What each core has answered: the one the page is connected to, and those of the machines it lists, by name. */
  readonly #answers = new Map<string | undefined, InputAnswers>();
  #written: Written[] = [];
  /** Where the session ended, once it did. */
  #end: number | null = null;
  /** Keys and pastes written. */
  #inputs = 0;
  /** Carried on, and what the page asked behind the break has no answer yet. */
  #breakOpen = false;
  #silent = false;

  /**
   * `sent`: how many records the session has sent. `ask`: a small call the core of that machine answers at once; without
   * a name, the core the page is connected to. `uploading`: whether a large request, a file, may still be on its way.
   * `everyKey`: ask behind every key without waiting for the last answer. `queued`: it goes out between the pieces of a
   * large input. `host`: the clock of that machine's host.
   */
  constructor(
    sent: () => number,
    ask: (queued: boolean, machine: string | undefined) => Promise<unknown>,
    uploading: () => boolean,
    everyKey = false,
    host?: (machine: string | undefined) => HostWatch,
  ) {
    this.#everyKey = everyKey;
    this.#sent = sent;
    this.#ask = ask;
    this.#uploading = uploading;
    this.#host = host;
  }

  #of(machine: string | undefined): InputAnswers {
    const known = this.#answers.get(machine);
    if (known !== undefined) return known;
    const ask = (queued: boolean): Promise<unknown> => this.#ask(queued, machine);
    const host = this.#host?.(machine) ?? NO_CLOCK;
    const own = machine === undefined;
    const tell = (news: AnswerNews): void => {
      if (own) this.#hush(news === "silent");
      for (const listener of listeners) listener(this, machine, news);
    };
    const answers = new InputAnswers(ask, this.#uploading, own && this.#everyKey, host, tell, own);
    this.#answers.set(machine, answers);
    return answers;
  }

  /**
   * Whether nothing at all has come from the page's own core for as long as a key may take, with one unanswered there
   * (#5149). The line itself is given up much later, so until then this alone says that it does not answer.
   */
  get silent(): boolean {
    return this.#silent;
  }

  #hush(silent: boolean): void {
    if (silent === this.#silent) return;
    this.#silent = silent;
    for (const changed of hushed) changed();
  }

  /** How many keys and pastes were written so far. */
  get inputs(): number {
    return this.#inputs;
  }

  /**
   * Whether the input `nth` (1 for the first) is known to have reached the core it was written for, by an answer of that
   * core from behind it. `machine`: the added machine its terminal is on.
   */
  arrived(nth: number, machine?: string): boolean {
    return this.#of(machine).arrived(nth);
  }

  /** Whether a program may have ended during the last break without the page having heard of it (`breakOver`). */
  get freshFromBreak(): boolean {
    return this.#breakOpen;
  }

  /** The core has answered a question asked behind the break and the first `inputs` inputs: it has them. */
  breakOver(inputs: number): void {
    this.#breakOpen = false;
    this.#of(undefined).arrivedTo(inputs);
  }

  /** Whether something large may be on its way to that core: an answer from behind it says nothing about the line. */
  behindLarge(machine: string | undefined): boolean {
    return this.#uploading() || this.#of(machine).behindLarge;
  }

  /** Asks that core at once, and tells whether the last input written for it came by itself (InputAnswers.cameAlone). */
  cameAlone(machine: string | undefined): Promise<boolean> {
    return this.#of(machine).cameAlone();
  }

  /** Asks that core at once behind what was written for it (InputAnswers.askNow). */
  askNow(machine: string | undefined): Promise<boolean> {
    return this.#of(machine).askNow();
  }

  /** Runs `write`, and notes the records it sent as input of this kind from that moment. */
  write(
    write: (between: () => void) => boolean,
    {
      kind,
      at,
      lineBegun,
      blank,
      runs,
      machine,
    }: Pick<Written, "kind" | "at" | "lineBegun"> & {
      readonly blank?: boolean;
      readonly runs?: boolean;
      readonly machine?: string;
    },
    { notSent, late }: InputNotices,
  ): boolean {
    // Nobody is told about these, and a session is not ended for them.
    if (kind === "pointer" || kind === "answer") return write(() => undefined);
    const first = this.#sent();
    const answers = this.#of(machine);
    let large = false;
    const written = write(() => {
      large = true;
      answers.between();
    });
    if (this.#sent() > first) this.#written.push({ first, last: this.#sent() - 1, kind, at, lineBegun, notSent });
    if (this.#written.length > KEPT) this.#written.shift();
    if (!written) return false;
    this.#inputs += 1;
    answers.wrote(this.#inputs, { kind, large, blank, runs, last: this.#sent() - 1, late });
    return true;
  }

  /** The line under the session is gone. */
  lineLost(): void {
    this.#hush(false);
    for (const answers of this.#answers.values()) answers.lineLost();
  }

  /** The session is carried on over a new line. */
  lineBack(): void {
    for (const answers of this.#answers.values()) answers.lineBack();
  }

  /** Something came from the core, an echo perhaps: a question the browser's timers have held back goes out behind it. */
  heard(): void {
    this.#hush(false);
    for (const answers of this.#answers.values()) answers.heard();
  }

  /** ResumeOptions.endsAt: the first record from `received` on that holds a key pressed too long ago. */
  readonly endsAt = (received: number): number | null => {
    for (const answers of this.#answers.values()) answers.hostHas(received);
    this.#breakOpen = true;
    // It has ended, and that was told: another try must not send the rest after all.
    if (this.#end !== null) return Math.max(this.#end, received);
    this.#written = this.#written.filter(({ last }) => last >= received);
    const late = this.#written.findIndex(({ kind, at }) => kind === "key" && ageMs(at) >= KEY_LATE_MS);
    const behind = late === -1 ? [] : this.#written.slice(late);
    const [first] = behind;
    if (first === undefined) return null;
    this.#end = first.first;
    this.#written = [];
    for (const answers of this.#answers.values()) answers.ended();
    // Each terminal is told once, by its own first input that is not sent.
    const told = new Set<Written["notSent"]>();
    for (const { notSent, lineBegun } of behind)
      if (!told.has(notSent)) {
        told.add(notSent);
        notSent(lineBegun);
      }
    return first.first;
  };
}

/** The input written into each connection the store has opened. */
export const sessionInput = new WeakMap<HcConnection, SessionInput>();

const hushed = new Set<() => void>();
/** Tells when `silent` changes, on every connection. */
export function watchSilence(changed: () => void): () => void {
  hushed.add(changed);
  return () => hushed.delete(changed);
}

type Listener = (input: SessionInput, machine: string | undefined, news: AnswerNews) => void;
const listeners = new Set<Listener>();
/** Tells what each machine answers to the questions behind the input written for it, on every connection. */
export function watchAnswers(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
