import type { HcConnection, TerminalStream } from "@doriface/client";
import { type InputKind, type InputNotices, type SessionInput, sessionInput } from "../connection/session-input.ts";
import { KEY_LATE_MS } from "../connection/input-answers.ts";
import { ageMs, type Moment, momentNow } from "../connection/moment.ts";
import { waitingInput } from "../connection/waiting-input.ts";
import type { UnprovenLinks } from "../connection/wake.ts";
import type { Refused } from "./input-marks.ts";
import { addsNothing, isInterrupt, isSignal, lineBegunAfter, runsLine, textOf } from "./line-begun.ts";
import type { MachineLines } from "./machine-lines.ts";
import type { MarkedInput, TypedInput } from "./marked-input.ts";
import type { TerminalInput } from "./terminal-view-props.ts";
import { type Hold, ownTyping, type TypingStore } from "./typing-state.ts";

/** Where input goes: the open stream, which answers false once it is no longer open. */
export interface InputSink {
  /**
   * `person`: the person typed it, not the terminal answering a program's query (#2794). `typed`: it is a key or a paste,
   * which the host may have to judge by its age. `between`: runs after each piece of a large input but its last.
   */
  write(data: TerminalInput, person: boolean, between?: () => void, typed?: TypedInput): boolean;
}

/**
 * A stream as the sink of a terminal's input: the person's input goes as typed input, and the terminal's own answers as
 * automatic input (AUTOMATIC_INPUT where the core takes it, else DATA), which the core never counts as the person typing.
 */
export function streamSink(
  stream: Pick<TerminalStream, "write" | "writeAutomatic">,
  marked?: (data: TerminalInput, typed: TypedInput, between?: () => void) => boolean,
): InputSink {
  return {
    write: (data, person, between, typed) => {
      if (!person) return stream.writeAutomatic(data);
      return typed === undefined || marked === undefined ? stream.write(data, between) : marked(data, typed, between);
    },
  };
}

/** One input waiting to be written, with whether the person typed it: the mark lives and goes with the input. */
export interface HeldEntry {
  readonly data: TerminalInput;
  readonly person: boolean;
  readonly kind: InputKind;
  /** The keystroke, or when it was pasted or answered. */
  readonly at: Moment;
  /** It could not be written when it was given. */
  readonly waited?: true;
}

/**
 * How long input waits before it is dropped: never sent stale (#1489, #2003). A typed key's time is its own, from the
 * keystroke (#5286); a paste's and an answer's starts once its stream, link or machine's line is known to be down.
 */
export const HOLD_MS = KEY_LATE_MS;
/** The most input, in bytes, that waits; more is dropped rather than sent late (#1489, #2003). */
export const HOLD_BYTES = 4096;

/** Why input that waited was dropped. `unconfirmed`: what was written before it may not have arrived either. */
export type Dropped = "expired" | "overflow" | "unconfirmed";

/** The added machine a terminal is on: while its line is down, input waits for it instead of being lost (#1489). */
export interface MachineHold {
  readonly lines: MachineLines;
  /** Retire the old viewer before the queue drains. Its replacement is writable after the attach reply. */
  readonly renewViewer?: () => void;
  /** The terminal's added machine by name; undefined for a terminal on the machine the page is connected to. */
  readonly machine: () => string | undefined;
  /**
   * Input that waited was dropped, none of it sent (`unconfirmed` comes also when none waited); `machine` is the added
   * machine it waited for, if any.
   */
  readonly dropped: (why: Dropped, machine: string | undefined) => void;
  /** Where the terminal's typing stands, kept beyond its view; absent, this input keeps its own. */
  readonly typing?: TypingStore;
  /** The marks typed input goes out with; absent, it goes without, and any host types it however late. */
  readonly marks?: Pick<MarkedInput, "ready" | "keepsApart" | "repainted" | "lineDown">;
  /** Typed input went out, but the line stalled and may have delivered it too late; nothing was dropped. */
  readonly cameLate?: () => void;
}

/**
 * What waited for the answer behind a Ctrl+C goes this much later: the answer says that the core has the key, not that the
 * shell is done with it. Even alone in a terminal, bash joins 1 of 100 commands that come 30 ms behind it, and none of 480
 * that come after 100 ms.
 */
const APART_MS = 100;
/**
 * What waited there goes at the distance it was typed, this at most: letters and an Enter in one piece are a paste to a
 * program that asks something, and it would not take the Enter for an answer.
 */
const AS_REPLAYED_MS = 50;

const encoder = new TextEncoder();
/** Ends a paste for a program in paste mode. */
const PASTE_END = "\u001b[201~";
/** Typed or pasted, and not a Ctrl+C or its like. */
const isTyped = ({ data, kind }: HeldEntry): boolean => (kind === "key" || kind === "paste") && !isSignal(textOf(data));
const sizeOf = ({ data }: HeldEntry): number => (typeof data === "string" ? encoder.encode(data).length : data.length);

/**
 * One terminal's typed input, written in the order typed (#1370), Ctrl+C included, whatever it waited for (#2303). A
 * Ctrl+C typed after a command is there to cancel it: sent first, it would reach an idle prompt and the command would
 * then run. In order, the worst case is keys meant for the shell reaching a program still running, as on a local
 * terminal.
 *
 * Every input joins `pending` and leaves it only when a write took it, so none is written twice. It is written at once
 * unless the view's link is being proved after a wake: then it waits until the link answers, and goes to the same stream;
 * a link that does not answer is dropped, and what waited goes to the next stream with the reattach.
 *
 * Input for a terminal whose added machine's line is down waits too, since hc drops it while keeping the stream open
 * (#1489). Whatever it waits for (a stream after a drop, a link being proved, a machine's line) the wait is the same
 * (#2003): past HOLD_BYTES, or HOLD_MS after the link is known to be down, what waits is dropped, and the view says it
 * was not sent. HOLD_MS is the input's, not its cause's: a machine's line back while the stream is still down keeps the
 * time already waited (#2303). A link being proved is not known down: its check has its own deadline
 * (WAKE_PROBE_MAX_MS), and HOLD_MS starts if it fails.
 *
 * A typed key is bound more tightly (#5286): it is written within HOLD_MS of the keystroke or not at all, whatever it
 * waits for, a link being proved or a session being carried on included. Its age is read again right before the write,
 * since no timer fires while the computer sleeps.
 *
 * Once a key was not sent, or may not have arrived, the terminal is held: nothing the person types, pastes or clicks is
 * sent or kept until they say so ({@link typeOn}), so the rest of a line never runs without its beginning. The hold is the
 * terminal's: neither time nor a new stream or session ends it.
 */
export class HeldInput {
  /** Typed and not written yet, oldest first: no stream was open, the link was being proved, or the machine was away. */
  readonly pending: HeldEntry[] = [];
  /** True while a drain is inside sink.write, so a release that fires from there does not take a byte twice (#1490). */
  #flushing = false;
  readonly #links: UnprovenLinks;
  readonly #connection: () => HcConnection;
  readonly #sink: () => InputSink | null;
  readonly #hold: MachineHold | undefined;
  /** Bytes waiting, and the drop due once HOLD_MS has passed; none while nothing waits. */
  #heldBytes = 0;
  /** Fires when the oldest typed key waiting is HOLD_MS old. */
  #aging: ReturnType<typeof setTimeout> | undefined;
  readonly #typing: TypingStore;
  /** The person's last input: its session, its number there, and the number of the last one that had waited here. */
  #last: {
    readonly session: SessionInput;
    readonly machine: string | undefined;
    readonly nth: number;
    readonly waited: number;
    /** The number of the last key: a paste may arrive late. */
    readonly key: number;
  } | null = null;
  /** When Ctrl+C was asked for that has not gone out. It is for the program that ran then, never for a new one. */
  #interruptAt: Moment | undefined;
  /** Fires when that has waited for HOLD_MS. */
  #lapsing: ReturnType<typeof setTimeout> | undefined;
  /**
   * What is asked about, and must be there before the next input goes: a Ctrl+C before anything but another one, or typed
   * input before a Ctrl+C. A shell that gets both in one instant keeps its half line, or loses what follows (#5328). With
   * a host that sees to that itself nothing `waits`; it is asked only whether the Ctrl+C is there.
   */
  #apart: { readonly session: SessionInput; readonly behind: "signal" | "typing"; readonly waits: boolean } | null =
    null;
  /** What goes next was kept behind a Ctrl+C, and goes as it was typed. */
  #spread = false;
  #breaking: ReturnType<typeof setTimeout> | undefined;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  /** The added machine the due drop waits for; undefined when it waits for this terminal's own stream (#2266 review 3). */
  #expiryFor: string | undefined;

  constructor(links: UnprovenLinks, connection: () => HcConnection, sink: () => InputSink | null, hold?: MachineHold) {
    this.#links = links;
    this.#connection = connection;
    this.#sink = sink;
    this.#hold = hold;
    this.#typing = hold?.typing ?? ownTyping();
  }

  /** Whether the person's input is held until they say {@link typeOn}. */
  get held(): boolean {
    return this.#typing.get().hold !== null;
  }

  /** Whether the start of a line went out and its end did not. Never the text. */
  get lineBegun(): boolean {
    return this.#typing.get().lineBegun;
  }

  /** The person has seen that something was not sent, and types on: what they type from here on is new. */
  typeOn(): void {
    this.#endInterrupt(null);
    this.#typing.set({ hold: null, clearInDoubt: false });
  }

  /**
   * The same with Ctrl+C in front of what they type, for a line whose start went out. Only while connected: written in
   * one instant with the next line, a shell can miss it and run both lines as one.
   */
  interruptAndTypeOn(): void {
    this.#interruptAt = momentNow();
    this.#interrupt();
    if (this.#interruptAt === undefined) return;
    this.#noteInterrupt("waiting");
    clearTimeout(this.#lapsing);
    this.#lapsing = setTimeout(() => this.#endInterrupt("not sent"), HOLD_MS);
  }

  /** The Ctrl+C that was asked for waits no more; `as` stands in the notice. */
  #endInterrupt(as: Hold["interrupt"]): void {
    clearTimeout(this.#lapsing);
    this.#interruptAt = undefined;
    this.#noteInterrupt(as);
  }

  /** The view goes while one waits: it is not sent later, and the person reads that when they come back. */
  #leaveInterrupt(): void {
    if (this.#interruptAt !== undefined) this.#endInterrupt("not sent");
  }

  #noteInterrupt(interrupt: Hold["interrupt"]): void {
    const { hold } = this.#typing.get();
    if (hold !== null && hold.interrupt !== interrupt) this.#typing.set({ hold: { ...hold, interrupt } });
  }

  /** Sends the Ctrl+C that was asked for, alone and once the host's clock is known; until then the input stays held. */
  #interrupt(): void {
    const at = this.#interruptAt;
    if (at === undefined) return;
    // The timer can be late: none fires while the computer sleeps.
    if (ageMs(at) >= HOLD_MS) return this.#endInterrupt("not sent");
    if (!this.#open() || !this.#markable("key")) return;
    this.typeOn();
    this.send("\u0003", "key", at);
  }

  /**
   * Holds the person's input. The first reason stands: it is the one they have to look into. A doubt takes its place, since
   * what was written lies before what waited behind it. So does anything that befalls the Ctrl+C behind which something
   * was not sent: now that key is not there either.
   */
  #stop(why: Hold["why"], lineBegun = this.lineBegun, what: Hold["what"] = "typing"): void {
    const since = why === "unknown" ? momentNow() : null;
    const { hold: held } = this.#typing.get();
    const hold =
      held === null || held.why === "behind signal" || (why === "unknown" && held.why !== "unknown")
        ? {
            why,
            what,
            longer: why === "not sent" || held?.longer === true,
            since,
            beat: held?.beat ?? false,
            interrupt: held?.interrupt ?? null,
          }
        : held;
    this.#typing.set({ hold, lineBegun });
    this.#timeBreak();
  }

  /**
   * Input that waited here is gone without having been written: the view it waited in was left, or its program
   * restarted, which can turn out after the view was left. The new program has no half-typed line.
   */
  lost(entries: readonly HeldEntry[], why: "left" | "restarted"): void {
    if (why === "restarted") this.#endInterrupt(null);
    else this.#leaveInterrupt();
    this.#lose(entries, why);
    if (why === "restarted") this.#typing.set({ pasteOpen: false, clearInDoubt: false });
    const { hold } = this.#typing.get();
    // By a late answer the person may have typed on already: what is at the prompt then is theirs.
    if (why === "left" || (entries.length === 0 && hold?.why !== "left")) return;
    this.#typing.set({ lineBegun: false, hold: hold?.why === "left" ? { ...hold, why } : hold });
  }

  /**
   * Every input that waited and is not written passes here. Anything the person typed or pasted holds what they type
   * next, a paste as well as a key: either can be the beginning of a line. A click or a program's answer is neither.
   */
  #lose(entries: readonly HeldEntry[], why: Hold["why"]): void {
    const first = entries.find(({ kind }) => kind === "key" || kind === "paste");
    if (first !== undefined) this.#stop(why, this.lineBegun, first.kind === "paste" ? "paste" : "typing");
  }

  /** Finds out whether the break behind a key in doubt is longer than HOLD_MS. */
  #timeBreak(): void {
    clearTimeout(this.#breaking);
    const { hold } = this.#typing.get();
    if (hold === null || hold.since === null) return;
    const left = HOLD_MS - ageMs(hold.since);
    if (left > 0) this.#breaking = setTimeout(() => this.#timeBreak(), left);
    else this.#typing.set({ hold: { ...hold, longer: true, since: null } });
  }

  /** The connection is back: the break is as long as it was. */
  #breakEnded(): void {
    this.#timeBreak();
    clearTimeout(this.#breaking);
    const { hold } = this.#typing.get();
    if (hold !== null && hold.since !== null) this.#typing.set({ hold: { ...hold, since: null } });
  }

  /** What the person types now would be written at once. */
  ready(): boolean {
    return (
      !this.held && !this.#typing.get().clearInDoubt && this.#open() && this.#markable("key") && !this.#waitsBehind("")
    );
  }

  /** A host that judges typed input by its age needs its time first, and one that fell silent takes none. */
  #markable(kind: InputKind): boolean {
    return (kind !== "key" && kind !== "paste") || this.#hold?.marks?.ready() !== false;
  }

  /** Whether this has to wait for what is asked about (#apart). */
  #waitsBehind(text: string): boolean {
    if (this.#apart?.waits !== true || this.#apart.session !== sessionInput.get(this.#connection())) return false;
    return this.#apart.behind === "typing" || !isSignal(text);
  }

  /** Asks the terminal's core behind what was just written, and lets the next input go once that is there. */
  #keepApart(behind: "signal" | "typing"): void {
    const session = sessionInput.get(this.#connection());
    const machine = this.#hold?.machine();
    if (session !== undefined && this.#hostKeepsApart)
      return behind === "signal" ? this.#askAfter(session, machine) : undefined;
    // Behind a large paste or a file the answer takes as long as that, and what is typed goes as it comes.
    if (session === undefined || session.behindLarge(machine)) return;
    const apart = { session, behind, waits: true };
    this.#apart = apart;
    const heard = (alone: boolean): void => {
      if (this.#apart !== apart) return;
      // What follows would go on with a half line that is still there.
      if (behind === "signal")
        this.#typing.set(alone ? { clearInDoubt: false } : { clearInDoubt: true, lineBegun: true });
      if (!alone && behind === "signal") this.#loseTyped();
      this.#spread = true;
      this.#pause(APART_MS);
    };
    void session.cameAlone(machine).then(heard);
  }

  get #hostKeepsApart(): boolean {
    return this.#hold?.marks?.keepsApart === true;
  }

  /** Asks whether the signal key just written is there: until then its connection can end with the old line still standing. */
  #askAfter(session: SessionInput, machine: string | undefined): void {
    const apart = { session, behind: "signal", waits: false } as const;
    this.#apart = apart;
    const heard = (there: boolean): void => {
      if (this.#apart !== apart || !there) return;
      this.#apart = null;
      this.#typing.set({ clearInDoubt: false });
    };
    void session.askNow(machine).then(heard);
  }

  /** Lets the next input go this much later. */
  #pause(ms: number): void {
    const session = sessionInput.get(this.#connection());
    if (session === undefined || ms <= 0) return;
    const apart = { session, behind: this.#apart?.behind ?? "typing", waits: true };
    this.#apart = apart;
    setTimeout(() => {
      if (this.#apart !== apart) return;
      this.#apart = null;
      this.retry();
    }, ms);
  }

  /** What was typed and pasted and still waits is not sent; a program's answers and a Ctrl+C are. */
  #loseTyped(): void {
    const lost = this.pending.filter(isTyped);
    this.pending.splice(0, Infinity, ...this.pending.filter((entry) => !isTyped(entry)));
    this.#heldBytes = this.pending.reduce((bytes, entry) => bytes + sizeOf(entry), 0);
    this.#lose(lost, "behind signal");
  }

  /** Input could be written now: a stream is open and proven, the machine is here, nothing waits. */
  #open(): boolean {
    return (
      this.pending.length === 0 &&
      this.#sink() !== null &&
      !this.#links.has(this.#connection()) &&
      this.#awayMachine() === undefined
    );
  }

  /** `at`: the keystroke, when it was not just now. */
  send(data: TerminalInput, kind: InputKind = "key", at: Moment = momentNow()): void {
    const { hold } = this.#typing.get();
    if (hold !== null && kind !== "answer") {
      if (kind !== "pointer") this.#typing.set({ hold: { ...hold, beat: !hold.beat } });
      // A program that runs can be stopped at once: Ctrl+C goes out while connected. It does not open the input.
      if (kind !== "key" || !this.#open() || !isInterrupt(textOf(data))) return;
    }
    const entry = { data, person: kind !== "answer", kind, at };
    if (this.#typing.get().clearInDoubt && isTyped(entry)) return this.#lose([entry], "behind signal");
    if (this.#open() && this.#markable(kind) && !this.#waitsBehind(textOf(data))) {
      this.pending.push(entry);
      return this.flush();
    }
    this.#wait(this.#awayMachine(), entry);
    if (!this.#links.has(this.#connection())) this.flush();
  }

  /**
   * The connection ended, or the line to the terminal's machine did. The person's last input is there if a question asked
   * behind it was answered; no other sign of the core or the host says so, since output, credit and heartbeats come for
   * what was sent before it too (#5183).
   */
  ended(): void {
    const { unanswered } = this;
    // Nobody knows whether that Ctrl+C came: the line it was to clear may be there.
    if (unanswered && this.#apart?.behind === "signal") this.#typing.set({ clearInDoubt: true, lineBegun: true });
    this.#apart = null;
    this.#last = null;
    if (unanswered) this.unconfirmed();
  }

  /** Whether the core that has the person's last input to take has not said yet that it has it. */
  get unanswered(): boolean {
    const last = this.#last;
    return last !== null && !last.session.arrived(last.nth, last.machine);
  }

  /** The same of the last key. */
  get unansweredKey(): boolean {
    const last = this.#last;
    return last !== null && !last.session.arrived(last.key, last.machine);
  }

  /**
   * The program is lost while its terminal may get another one. It can have ended before what waited here was written, or
   * before what the page had written went out once more behind a break. The core drops both, so unanswered they may not
   * have arrived. Anything else may as well have ended the program.
   */
  programLost(): void {
    this.#endInterrupt(null);
    const last = this.#last;
    if (last !== null && !last.session.arrived(last.session.freshFromBreak ? last.nth : last.waited, last.machine))
      this.unconfirmed();
    this.#last = null;
  }

  /**
   * The person's last input may not have arrived. It is not written again, and what waited after it is not written
   * either: the program could get a command with a hole in it.
   */
  unconfirmed(): void {
    // That is said of all that was written so far.
    this.#told(0);
    this.#stop("unknown");
    this.#drop("unconfirmed", undefined);
  }

  /**
   * The host did not type what was written from some input on, and ended the stream (contract v1.15). Null: it does not
   * say from where on. The page attaches again by itself; nothing goes into the new stream before the person says so, unless
   * they have done that already: told that it might not have arrived, they typed on.
   */
  refused(refused: Refused | null, why: "not sent" | "behind signal"): void {
    this.#apart = null;
    const told = this.#last === null;
    this.#last = null;
    // What was refused never ran, so it is not called late. What was typed before it did run.
    this.#told(refused?.nth ?? 0);
    if (refused?.pasteOpen === true) this.#typing.set({ pasteOpen: true });
    if (told && !this.held) return;
    if (told && refused !== null) this.#knownOf(why);
    if (refused === null) this.#stop(why);
    else this.#stop(why, refused.started, refused.what);
    this.#release();
    this.pending.length = 0;
    this.#hold?.dropped("expired", undefined);
  }

  /**
   * What was in doubt when the terminal was held did not reach it from some input on, and what lies before that did: the
   * notice says so.
   */
  #knownOf(why: Hold["why"]): void {
    const { hold } = this.#typing.get();
    if (hold?.why === "unknown") this.#typing.set({ hold: { ...hold, why, since: null } });
  }

  /** What input waited for may be there: the host's clock was read. */
  retry(): void {
    this.#interrupt();
    if (this.pending.length > 0 && !this.#links.has(this.#connection())) this.flush();
  }

  /**
   * Drops the first typed key that has waited HOLD_MS and all input behind it, and says so.
   */
  #dropLate(): void {
    // A click or a scroll that comes late is wrong, too, and nothing to tell anybody.
    const fresh = this.pending.filter(({ kind, at }) => kind !== "pointer" || ageMs(at) < HOLD_MS);
    if (fresh.length < this.pending.length) this.pending.splice(0, Infinity, ...fresh);
    const late = this.pending.findIndex(({ kind, at }) => kind === "key" && ageMs(at) >= HOLD_MS);
    if (late === -1) return;
    this.#lose(this.pending.splice(late), "not sent");
    if (this.pending.length === 0) this.#release();
    else this.#heldBytes = this.pending.reduce((bytes, entry) => bytes + sizeOf(entry), 0);
    this.#hold?.dropped("expired", this.#awayMachine());
  }

  /** Writes what waits until the stream refuses one; the refused input stays first in line for the next stream. */
  flush(): void {
    const sink = this.#sink();
    if (sink === null || this.#awayMachine() !== undefined) return;
    this.#drain(sink);
  }

  #drain(sink: InputSink): void {
    // A release can fire from inside sink.write - the link proving, or a machine's line coming back - before the loop
    // has shifted the byte that write just took. Draining again from there would take the same byte twice (#1490).
    if (this.#flushing) return;
    this.#flushing = true;
    this.#breakEnded();
    // The program shows what it got of a paste that was cut, and takes what follows for typing, only once the paste ends.
    if (this.#typing.get().pasteOpen && sink.write(PASTE_END, false)) this.#typing.set({ pasteOpen: false });
    /** Typed input that had waited went out in this drain. */
    let typed = false;
    try {
      for (this.#dropLate(); ; this.#dropLate()) {
        const [next] = this.pending;
        if (next === undefined || !this.#markable(next.kind)) break;
        const signal = next.waited === true && isSignal(textOf(next.data));
        if (signal && typed) this.#keepApart("typing");
        if (this.#waitsBehind(textOf(next.data))) break;
        if (!this.#write(sink, next)) break;
        this.pending.shift();
        typed = next.waited === true && (next.kind === "key" || next.kind === "paste") && !signal;
        const [after] = this.pending;
        if (this.#spread && typed && after !== undefined && isTyped(after))
          this.#pause(Math.min(AS_REPLAYED_MS, after.at.ticks - next.at.ticks));
      }
    } finally {
      this.#flushing = false;
    }
    if (this.pending.length === 0) {
      this.#spread = false;
      return this.#release();
    }
    // A write the stream refused (it closed during that write) leaves input waiting like any other (#2266 review).
    this.#rewait();
  }

  /** Hands what waits to a stream that has just opened, in order; what it refuses waits for the next. */
  drainTo(sink: InputSink): void {
    this.#drain(sink);
    this.#interrupt();
  }

  /** Writes one input, noted in its session by when its key was pressed: a resume must not send that late either. */
  #write(sink: InputSink, entry: HeldEntry): boolean {
    const { data, person, kind, at, waited } = entry;
    const { lineBegun } = this;
    const typed = kind === "key" || kind === "paste";
    const mark = typed ? { paste: kind === "paste", at, lineBegun } : undefined;
    const write = (between: () => void): boolean => sink.write(data, person, between, mark);
    const session = sessionInput.get(this.#connection());
    if (session === undefined) return false;
    const machine = this.#hold?.machine();
    const blank = !lineBegun && addsNothing(textOf(data));
    const runs = typed && runsLine(textOf(data));
    const input = { kind, at, lineBegun, blank, runs, ...(machine === undefined ? {} : { machine }) };
    const written = session.write(write, input, { notSent: this.#notSent, late: this.#late.tell });
    if (written && typed) {
      // One typed on the keyboard went out: the button's must not follow it, nor may the notice say that none was sent.
      if (this.held && isInterrupt(textOf(data))) this.#endInterrupt(null);
      const nth = session.inputs;
      const before = this.#last?.session === session ? this.#last : { waited: 0, key: 0 };
      const last = { waited: waited === true ? nth : before.waited, key: kind === "key" ? nth : before.key };
      this.#last = { session, machine, nth, ...last };
      this.#typing.set({ lineBegun: lineBegunAfter(textOf(data), lineBegun) });
      if (kind === "key" && isSignal(textOf(data))) this.#keepApart("signal");
    }
    return written;
  }

  /** What became of input already written; when the host never got it, nothing typed behind it is sent either. */
  readonly #notSent: InputNotices["notSent"] = (lineBegun) => {
    if (this.#last === null) this.#knownOf("not sent");
    this.#stop("not sent", lineBegun);
    // That is told now. Another terminal's input may still be on its way ahead of where the session ended.
    this.#last = null;
    this.#release();
    this.pending.length = 0;
    this.#hold?.dropped("expired", undefined);
  };
  #late = this.#lateWord();

  /** Something was said of the input from `nth` on: that it came late is not said of that as well. */
  #told(nth: number): void {
    this.#late.before = Math.min(this.#late.before, nth);
    this.#late = this.#lateWord();
  }

  /**
   * The word for input that came late, about what is written until something else is said of it: a refusal is here first,
   * since the clock of a host that judges input is asked before this word (InputAnswers).
   */
  #lateWord(): { before: number; readonly tell: InputNotices["late"] } {
    const word = {
      before: Number.POSITIVE_INFINITY,
      tell: (nth: number): void => {
        if (nth < word.before) this.#hold?.cameLate?.();
      },
    };
    return word;
  }

  /** Writes what waited once this view's link is proved or its machine is back; returns the cleanup for the view. */
  watch(): () => void {
    this.#timeBreak();
    const proved = this.#links.subscribe((connection, proven) => {
      if (connection !== this.#connection()) return;
      if (proven) this.flush();
      else if (this.pending.length > 0) this.#expireIn(undefined);
    });
    const awayOn = (): HcConnection | null => (this.#awayMachine() === undefined ? null : this.#connection());
    let away = awayOn();
    const lines = this.#hold?.lines.subscribe((connection) => {
      if (connection !== this.#connection()) return;
      // The word can be of another machine: only this one's going down ends what was repainted.
      const wasAway = away;
      away = awayOn();
      if (away === null) this.#back();
      else if (away !== wasAway) this.#hold?.marks?.lineDown();
    });
    return () => {
      proved();
      lines?.();
      this.#release();
      clearTimeout(this.#aging);
      clearTimeout(this.#breaking);
      this.#leaveInterrupt();
    };
  }

  /** The terminal's added machine while its line is down, as last read; undefined otherwise. */
  #awayMachine(): string | undefined {
    const machine = this.#hold?.machine();
    if (machine === undefined || this.#hold?.lines.down(this.#connection(), machine) !== true) return undefined;
    return machine;
  }

  /** Whether this is typed or pasted behind a Ctrl+C that waits for the line: what is typed in a break behind one never goes. */
  #behindSignal(entry: HeldEntry): boolean {
    if (this.#hostKeepsApart) return false;
    return isTyped(entry) && this.#away() && this.pending.some((waits) => isSignal(textOf(waits.data)));
  }

  /** Input that cannot be written now waits, in the order typed; a wait drained by a reattach starts afresh. */
  #wait(machine: string | undefined, entry: HeldEntry): void {
    if (this.#behindSignal(entry)) return this.#lose([entry], "behind signal");
    if (this.pending.length === 0) this.#release();
    this.#heldBytes += sizeOf(entry);
    this.pending.push({ ...entry, waited: true });
    if (this.#tooMuch()) return this.#drop("overflow", machine);
    if (this.#sink() === null) waitingInput.typed(this.#connection());
    if (machine !== undefined || this.#sink() === null || !this.#markable(entry.kind) || this.#apart?.waits === true)
      this.#expireIn(machine);
    this.#age();
  }

  /** Behind an open stream input waits for the host's clock alone: one answer, however large the paste. */
  #tooMuch(): boolean {
    return this.#heldBytes > HOLD_BYTES && this.#away();
  }

  /** The line to this terminal is not there, or not known to be. */
  #away(): boolean {
    return this.#sink() === null || this.#awayMachine() !== undefined || this.#links.has(this.#connection());
  }

  /** Books the drop of the oldest typed key waiting, if one waits. */
  #age(): void {
    clearTimeout(this.#aging);
    const oldest = this.pending.find(({ kind }) => kind === "key");
    if (oldest === undefined) return;
    this.#aging = setTimeout(
      () => {
        this.#dropLate();
        this.#age();
      },
      Math.max(0, HOLD_MS - ageMs(oldest.at)),
    );
  }

  /** What waits is dropped HOLD_MS from now, unless a drop is already due; it says what it waited for by then. */
  #expireIn(machine: string | undefined): void {
    if (this.#expiry !== undefined) return;
    this.#expiry = setTimeout(() => this.#drop("expired", this.#expiryFor), HOLD_MS);
    this.#expiryFor = machine;
  }

  /**
   * The machine's line is back, and what waited goes out in the order typed. If it still cannot, it waits on as input
   * for this terminal does: timed only while no stream is open (#2266 review), and then within the time it has already
   * waited, not a fresh HOLD_MS (#2303).
   */
  #back(): void {
    // Only a drop started for a machine's line is this return's to change: another machine's change is not.
    if (this.#expiry === undefined || this.#expiryFor === undefined) return;
    // The core can announce a connected machine before it reattaches that machine's viewers (#4113): the old stream
    // accepts writes in this gap but forwards them to the dead line. Its repaint says that the gap is over (#5885).
    if (this.pending.length > 0 && this.#sink() !== null && this.#hold?.marks?.repainted !== true)
      this.#hold?.renewViewer?.();
    // The stream is down too: the drop already due stays, now in this terminal's words. A stream that is open (a link
    // being proved, or one that takes it now) has no drop due: the check, or the write, settles it.
    if (this.#sink() === null) this.#expiryFor = undefined;
    else this.#release();
    this.#rewait();
    if (!this.#links.has(this.#connection())) this.flush();
  }

  /** What waits, after its cause changed: counted again, and timed, in this terminal's words, only while no stream is open. */
  #rewait(): void {
    this.#heldBytes = this.pending.reduce((bytes, entry) => bytes + sizeOf(entry), 0);
    if (this.#tooMuch()) return this.#drop("overflow", undefined);
    if (this.#sink() === null) this.#expireIn(undefined);
  }

  #drop(why: Dropped, machine: string | undefined): void {
    this.#release();
    const lost = this.pending.splice(0);
    this.#lose(lost, why === "overflow" ? "too much" : "not sent");
    // A reattach may have taken what waited already; then nothing was lost here.
    if (lost.length > 0 || why !== "expired") this.#hold?.dropped(why, machine);
  }

  #release(): void {
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#expiryFor = undefined;
    this.#heldBytes = 0;
  }
}
