import type { HcConnection } from "@doriface/client";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** The slowest line a paste is still given its time on, 4 KB/s: what is behind it is no sign of a stalled one before that. */
export const BYTES_PER_MS = 4;
/** More inputs than can be on their way: a session keeps 1 MiB of records, and one is never smaller than 50 bytes. */
const KEPT = 20_000;

/**
 * What an input is. A `key` is anything the person types: keys, the phone's keys and message field, dictation, an input
 * method's text. A `paste` may arrive late (#5183). A `pointer` is a mouse report the renderer writes for a program that
 * asked for them, an `answer` the terminal's own reply to a program: neither is told when it is not sent.
 */
export type InputKind = "key" | "paste" | "pointer" | "answer";

/** A moment on both clocks: one stands still while the computer sleeps, the other can be set back. */
export interface Moment {
  readonly wall: number;
  readonly ticks: number;
}
export const momentNow = (): Moment => ({ wall: Date.now(), ticks: performance.now() });
/** How long ago a moment was, by the clock that says more. */
export const ageMs = ({ wall, ticks }: Moment): number => Math.max(Date.now() - wall, performance.now() - ticks);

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
  readonly late: () => void;
}

/** How long after an answer the next question may go out: a person's typing costs one small call a second at most. */
const ASK_EVERY_MS = 1_000;
/**
 * How long after a key the question goes out. The host sends the first output at once and bundles what follows for 16 ms:
 * asked right behind the key, the answer would go first and its echo wait.
 */
const ASK_AFTER_MS = 8;

/**
 * What the person typed into one session, by the records it went out in; never the text. A key written into a line that
 * had gone silent is sent again when the session is carried on, however old it is by then (#5286). The host says first
 * which records it has, so what it lacks is known exactly: with a key among them that is too old, the session ends there,
 * and every input from it on is told as not sent.
 */
export class SessionInput {
  readonly #sent: () => number;
  readonly #ask: () => Promise<unknown>;
  readonly #uploading: () => boolean;
  readonly #everyKey: boolean;
  /** Keys written since the last question, and whether one is out. */
  #unasked: { readonly at: Moment; readonly allowMs: number; readonly late: () => void }[] = [];
  #asking = false;
  #askSoon: ReturnType<typeof setTimeout> | undefined;
  /** How often the session was carried on or ended: a question from before says nothing about its keys (`#question`). */
  #resumes = 0;
  #written: Written[] = [];
  /** Where the session ended, once it did. */
  #end: number | null = null;
  /** Bytes pasted, and how many of them an answer has shown to be there: what is typed behind them takes as long. */
  #pasted = 0;
  #pastedThere = 0;
  /**
   * Keys and pastes written, and how many of them an answer has shown to be there. Counted, not timed: a browser's clock
   * can give a key and the question before it the same time.
   */
  #inputs = 0;
  #answeredTo = 0;
  /** Carried on, and what the page asked behind the break has no answer yet. */
  #breakOpen = false;

  /**
   * `sent`: how many records the session has sent. `ask`: a small call the core answers at once. `uploading`: whether a
   * large request, a file, may still be on its way. `everyKey`: ask behind every key without waiting for
   * the last answer.
   */
  constructor(sent: () => number, ask: () => Promise<unknown>, uploading: () => boolean, everyKey = false) {
    this.#everyKey = everyKey;
    this.#sent = sent;
    this.#ask = ask;
    this.#uploading = uploading;
  }

  /** How many keys and pastes were written so far. */
  get inputs(): number {
    return this.#inputs;
  }

  /** Whether the input `nth` (1 for the first) is known to have reached the core, by an answer from behind it. */
  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** Whether a program may have ended during the last break without the page having heard of it (`breakOver`). */
  get freshFromBreak(): boolean {
    return this.#breakOpen;
  }

  /** The core has answered a question asked behind the break and the first `inputs` inputs: it has them. */
  breakOver(inputs: number): void {
    this.#breakOpen = false;
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
  }

  /** Runs `write`, and notes the records it sent as input of this kind from that moment. */
  write(
    write: () => boolean,
    { kind, at, lineBegun, bytes }: Pick<Written, "kind" | "at" | "lineBegun"> & { readonly bytes: number },
    { notSent, late }: InputNotices,
  ): boolean {
    // Nobody is told about these, and a session is not ended for them.
    if (kind === "pointer" || kind === "answer") return write();
    const first = this.#sent();
    const written = write();
    if (this.#sent() > first) this.#written.push({ first, last: this.#sent() - 1, kind, at, lineBegun, notSent });
    if (this.#written.length > KEPT) this.#written.shift();
    if (!written) return false;
    this.#inputs += 1;
    if (kind === "paste") this.#pasted += bytes;
    else this.#unasked.push({ at, allowMs: this.#allowMs(), late });
    if (this.#askSoon === undefined)
      this.#askSoon = setTimeout(() => {
        this.#askSoon = undefined;
        this.#question();
      }, ASK_AFTER_MS);
    return true;
  }

  /** How much longer an answer may take for what is pasted and has none yet; a file's size is not known here. */
  #allowMs(): number {
    return this.#uploading() ? Number.POSITIVE_INFINITY : (this.#pasted - this.#pastedThere) / BYTES_PER_MS;
  }

  /**
   * Asks the core something right behind the keys just written. It gets them in that order, so its answer says that they
   * are there: with one of them too old by then, it may have come late. Any other sign of the core would not do, since a
   * program that prints gives them all the time.
   */
  #question(): void {
    if (this.#asking || (this.#unasked.length === 0 && this.#pasted === this.#pastedThere)) return;
    this.#asking = !this.#everyKey;
    const keys = this.#unasked.splice(0);
    const pasted = this.#pasted;
    const inputs = this.#inputs;
    const resumes = this.#resumes;
    // Pasted since the keys were written: the question goes behind it, so its answer says when the paste was through.
    const nowMs = this.#allowMs();
    const answered = (): void => {
      this.#pastedThere = Math.max(this.#pastedThere, pasted);
      this.#answeredTo = Math.max(this.#answeredTo, inputs);
      // The answer waited out a break, not the keys: the host had them, or `endsAt` has judged them.
      if (this.#resumes !== resumes) return;
      const late = keys.filter(({ at, allowMs }) => ageMs(at) >= KEY_LATE_MS + Math.max(allowMs, nowMs));
      for (const tell of new Set(late.map((key) => key.late))) tell();
    };
    // A connection that ends first answers nothing: `endsAt`, or the terminal's own close, says what became of the keys.
    const settled = this.#ask().then(answered, () => undefined);
    if (this.#everyKey) return;
    void settled.then(() => setTimeout(() => ((this.#asking = false), this.#question()), ASK_EVERY_MS));
  }

  /** ResumeOptions.endsAt: the first record from `received` on that holds a key pressed too long ago. */
  readonly endsAt = (received: number): number | null => {
    this.#resumes += 1;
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
