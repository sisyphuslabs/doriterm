import type { HcConnection, StreamClose, TerminalStream } from "@doriface/client";
import { INPUT_REFUSALS } from "@doriface/protocol";
import type { HostClock, HostClocks, HostTime } from "../connection/host-clock.ts";
import { type AnswerNews, KEY_LATE_MS } from "../connection/input-answers.ts";
import type { Moment } from "../connection/moment.ts";
import { sessionInput, watchAnswers } from "../connection/session-input.ts";
import { InputMarks, type Refused, type Sent } from "./input-marks.ts";
import { LineLostReader } from "./line-lost.ts";
import type { TerminalInput } from "./terminal-view-props.ts";

/** What a mark says of an input: what it is, when it was typed, and whether a line was half-typed before it. */
export interface TypedInput {
  readonly paste: boolean;
  readonly at: Moment;
  readonly lineBegun: boolean;
}

type Stream = Pick<TerminalStream, "channel" | "write" | "writeMarked" | "onData">;

interface Opened {
  readonly marks: InputMarks;
  /** What was written into it, marked or not, and has no answer of the machine yet, oldest first. */
  unanswered: { readonly nth: number; readonly writtenAt: number }[];
  /** When the terminal last printed something. */
  heardAt: number;
}

export interface MarkedInputEvents {
  /** Input that waited may go. */
  readonly go: () => void;
  /** What was written and not answered may not have arrived. */
  readonly doubt: () => void;
  /** The machine answers again, over a new line: the old viewer is dead, though nobody closed it. */
  readonly renew: () => void;
  /** Whether the person's last input here has no answer yet. */
  readonly unanswered: () => boolean;
  /** Whether their last key has none. */
  readonly unansweredKey: () => boolean;
}

/** A line taken for dead is asked this often while something waits for it. */
const DEAD_ASK_MS = 1_000;
/** The machine that answers again is back; the core's own repaint of its viewer may still be on the way for this long. */
const REPAINT_MS = 1_000;
/** A host may keep input this long behind a Ctrl+C before it refuses it, while the core answers past it. */
const REFUSED_WITHIN_MS = 2_000;
const encoder = new TextEncoder();

/**
 * The marks of one view's typed input (contract v1.15): the host the terminal runs behind does not type what a silent
 * line delivers too late, if it is told when each key was pressed. A machine without a host of ours has no clock; its
 * terminals are marked for the host this page is connected to, which guards the way up to there.
 *
 * For a terminal on another machine it also says when that line broke or fell silent, which the page's own connection
 * does not show: the core dials a new line within milliseconds, so machine.list may say "connected" throughout. It drops
 * the keys that were on the old line, and those that come before it has reattached the viewer.
 *
 * On the computer the page is connected to a line falls silent as well (#5149). There it is kept: what was written comes
 * late or is refused, and what is typed behind it waits here for the answer, so that none of it gets old on the line.
 */
export class MarkedInput {
  readonly #clocks: HostClocks;
  readonly #connection: () => HcConnection;
  readonly #machine: () => string | undefined;
  readonly #stream: () => Stream | null;
  readonly #streams = new WeakMap<object, Opened>();
  /**
   * The stream whose line to the machine broke or fell silent: what goes into it is lost. No single answer may decide
   * whether that ever ends, so whoever wants to type into it asks again ({@link ready}).
   */
  #dead: { readonly stream: Stream; readonly why: "lost" | "silent"; answeredAt?: number } | null = null;

  /** The stream the core has repainted since the machine's line broke: it is on the new line. */
  #repainted: Stream | null = null;
  /** Breaks that machine.list told of and the terminal has not: a repaint read meanwhile is an earlier break's. */
  #untold = 0;

  /** Looks again at a silence that was not believed. */
  #again: ReturnType<typeof setTimeout> | undefined;
  /** When a dead line was asked last (`performance.now()`). */
  #askedDeadAt = Number.NEGATIVE_INFINITY;

  constructor(
    clocks: HostClocks,
    connection: () => HcConnection,
    machine: () => string | undefined,
    stream: () => Stream | null,
  ) {
    this.#clocks = clocks;
    this.#connection = connection;
    this.#machine = machine;
    this.#stream = stream;
  }

  /** The added machine the terminal is on. */
  get machine(): string | undefined {
    return this.#machine();
  }

  /** Whether the host the terminal runs behind keeps a signal key apart from the input around it. */
  get keepsApart(): boolean {
    return this.#clock().keepsApart;
  }

  /** Whether the viewer is on the machine's new line already, as the core's repaint shows. */
  get repainted(): boolean {
    return this.#repainted !== null && this.#repainted === this.#stream();
  }

  /** The machine's line is said to be down: a repaint from before says nothing of the next line. */
  lineDown(): void {
    this.#repainted = null;
    this.#untold += 1;
  }

  /** Whether typed input can go now; if not, asks for what is missing. */
  ready(): boolean {
    if (this.#dead !== null && this.#dead.stream === this.#stream()) {
      this.#askDead();
      return false;
    }
    if (this.#time() !== undefined) return true;
    const own = this.#clock();
    if (own.time === undefined) own.ask();
    else this.#clocks.of(this.#connection(), undefined).ask();
    return false;
  }

  /** A stream has opened: its output tells of the machine's line. */
  opened(stream: Stream, { go, doubt }: MarkedInputEvents): void {
    this.#untold = 0;
    const here: Opened = {
      marks: new InputMarks(stream.channel),
      unanswered: [],
      heardAt: Number.NEGATIVE_INFINITY,
    };
    this.#streams.set(stream, here);
    const reader = new LineLostReader();
    stream.onData((bytes) => {
      const { machine } = this;
      const lost = machine === undefined ? null : reader.read(bytes, machine);
      if (lost !== null) {
        doubt();
        // The sentence can come first, and a break too short for machine.list leaves only that.
        this.#untold = Math.max(-1, this.#untold - 1);
      }
      if (lost === "last") {
        this.#dead = { stream, why: "lost" };
        this.#repainted = null;
        // The core reattaches the viewer and repaints. When a program has printed the sentence no repaint comes: then the
        // machine's answer ends the wait, a while after it, with a new viewer.
        this.#askDead();
        return;
      }
      here.heardAt = performance.now();
      const paints = lost === "earlier" || (this.#dead?.stream === stream && this.#dead.why === "lost");
      // The repaint of an earlier break: the sentence of the last one is on its way, and its repaint behind it.
      if (paints && this.#untold > 0) return;
      if (paints) this.#repainted = stream;
      // Behind the sentence comes the repaint, over the new line; output alone does not say that a silent line goes on.
      if (this.#dead?.stream !== stream || (this.#dead.why !== "lost" && lost !== "earlier")) return;
      this.#dead = null;
      go();
    });
  }

  write(stream: Stream, data: TerminalInput, { paste, at, lineBegun }: TypedInput, between?: () => void): boolean {
    const here = this.#streams.get(stream);
    if (here === undefined) return stream.write(data, between);
    const connection = this.#connection();
    const now = performance.now();
    const nth = (sessionInput.get(connection)?.inputs ?? 0) + 1;
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    here.unanswered = here.unanswered.filter((sent) => !this.#there(sent));
    here.unanswered.push({ nth, writtenAt: now });
    const time = this.#time();
    if (!time) return stream.write(data, between);
    const { marks } = here;
    marks.settle((sent) => this.#there(sent) && now - sent.writtenAt > REFUSED_WITHIN_MS);
    // Only the host this page is connected to sees the file whose way the key shares.
    const near = this.#clocks.of(connection, undefined);
    const typed = {
      core: time.core,
      at: time.of(at),
      paste,
      behindPaste: marks.sent.some((sent) => sent.paste && !this.#there(sent)),
      behindUpload: connection.uploading && time.core === near.time?.core,
      lineBegun,
      nth,
    };
    let written = false;
    for (const { mark, bytes: piece } of marks.pieces(bytes, typed)) {
      if (written) between?.();
      // What went out is not taken back: refused as a whole, its beginning would be sent a second time.
      if (!stream.writeMarked(mark, piece)) return written;
      written = true;
    }
    this.#clock().refresh();
    return true;
  }

  /** What a CLOSE says of the input: undefined when it is no refusal, null when it does not say from where on. */
  refused(stream: object, { reason, from }: StreamClose): Refused | null | undefined {
    if (!INPUT_REFUSALS.has(reason)) return undefined;
    // It may have been started anew, and count from there.
    this.#clock().forget();
    return (from === undefined ? undefined : this.#streams.get(stream)?.marks.refused(from)) ?? null;
  }

  /**
   * Listens for the view; the returned function is for when it is left. For a terminal on another machine that asks at
   * once and goes on listening until the last input is answered: nobody reads the core's sentence about the line any more.
   */
  watch(events: MarkedInputEvents): () => void {
    const clocks = this.#clocks.subscribe((connection, machine) => {
      if (connection !== this.#connection() || (machine !== undefined && machine !== this.machine)) return;
      // A machine without a clock is marked for this host: its clock is asked before a key has to wait for it.
      this.ready();
      events.go();
    });
    const answers = watchAnswers((input, machine, news) => {
      if (machine === this.machine && input === sessionInput.get(this.#connection())) this.#heard(news, events);
    });
    return () => {
      clocks();
      answers();
      clearTimeout(this.#again);
      const [connection, machine] = [this.#connection(), this.machine];
      const session = sessionInput.get(connection);
      if (machine === undefined || session === undefined || !events.unanswered()) return;
      const stop = watchAnswers((input, on, news) => {
        if (input !== session || on !== machine) return;
        if (news === "answered" ? events.unanswered() : news === "silent" && connection.uploading) return;
        stop();
        if (news !== "answered") events.doubt();
      });
      void session.askNow(machine);
    };
  }

  #askDead(): void {
    const now = performance.now();
    // The question that found the page's own line silent is still on it, and has its answer as soon as any other.
    if (this.machine === undefined || now - this.#askedDeadAt < DEAD_ASK_MS) return;
    this.#askedDeadAt = now;
    void sessionInput.get(this.#connection())?.askNow(this.machine);
  }

  #heard(news: AnswerNews, events: MarkedInputEvents): void {
    const { go, doubt, renew } = events;
    const stream = this.#stream();
    const own = this.machine === undefined;
    clearTimeout(this.#again);
    if (news === "answered") {
      const dead = this.#dead;
      if (dead === null) return;
      const over = (): void => {
        if (this.#dead !== dead) return;
        this.#dead = null;
        if (dead.stream === this.#stream()) (own ? go : renew)();
      };
      if (dead.why === "silent") return over();
      dead.answeredAt ??= performance.now();
      this.#again = setTimeout(over, dead.answeredAt + REPAINT_MS - performance.now());
      return;
    }
    if (news === "silent") {
      if (stream === null || this.#connection().uploading) return;
      if (this.#prints(stream)) {
        // Output from just after the question disproves it only for now: the next word of a silence is 10 s away.
        this.#again = setTimeout(() => this.#heard("silent", events), DEAD_ASK_MS);
        return;
      }
      this.#dead = { stream, why: "silent" };
      // The page's own is asked again as the line goes on (HostWatch.movesAgain).
      if (!own) this.#clock().forget();
    }
    // The end of the page's own connection tells by itself, and until then a paste still arrives whole.
    if (own && (news === "failed" || !events.unansweredKey())) return;
    doubt();
    // What waits tries again, and with that asks again.
    if (news === "failed" && this.#dead?.stream === stream) setTimeout(go, DEAD_ASK_MS);
  }

  /** The answer takes long, but the line is not silent: output comes. */
  #prints(stream: Stream): boolean {
    const here = this.#streams.get(stream);
    return here === undefined || here.heardAt > performance.now() - KEY_LATE_MS;
  }

  #there({ nth }: Pick<Sent, "nth">): boolean {
    return sessionInput.get(this.#connection())?.arrived(nth, this.machine) === true;
  }

  #clock(): HostClock {
    return this.#clocks.of(this.#connection(), this.machine);
  }

  #time(): HostTime | null | undefined {
    const { time } = this.#clock();
    return time === null && this.machine !== undefined ? this.#clocks.of(this.#connection(), undefined).time : time;
  }
}
