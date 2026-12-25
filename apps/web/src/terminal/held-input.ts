import type { HcConnection, TerminalStream } from "@doriface/client";
import {
  ageMs,
  type InputKind,
  type InputNotices,
  KEY_LATE_MS,
  type Moment,
  momentNow,
  type SessionInput,
  sessionInput,
} from "../connection/session-input.ts";
import type { UnprovenLinks } from "../connection/wake.ts";
import type { MachineLines } from "./machine-lines.ts";
import type { TerminalInput } from "./terminal-view-props.ts";
import { type Hold, ownTyping, type TypingStore } from "./typing-state.ts";

/** Where input goes: the open stream, which answers false once it is no longer open. */
export interface InputSink {
  /** `person`: the person typed it, not the terminal answering a program's query (#2794). */
  write(data: TerminalInput, person: boolean): boolean;
}

/**
 * A stream as the sink of a terminal's input: the person's input goes as typed input, and the terminal's own answers as
 * automatic input (AUTOMATIC_INPUT where the core takes it, else DATA), which the core never counts as the person typing.
 */
export function streamSink(stream: Pick<TerminalStream, "write" | "writeAutomatic">): InputSink {
  return { write: (data, person) => (person ? stream.write(data) : stream.writeAutomatic(data)) };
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
  /** Typed input went out, but the line stalled and may have delivered it too late; nothing was dropped. */
  readonly cameLate?: () => void;
}

const encoder = new TextEncoder();
const sizeOf = ({ data }: HeldEntry): number => (typeof data === "string" ? encoder.encode(data).length : data.length);

const textOf = (data: TerminalInput): string => (typeof data === "string" ? data : new TextDecoder().decode(data));
/** What leaves nothing half-typed at a prompt: Enter and Ctrl+C, in the legacy encoding and the kitty one. */
const LINE_ENDS = ["\r", "\n", "\u0003", "\u001b[13u", "\u001b[13;1u", "\u001b[13;1:1u"];
/** Ctrl+C behind its escape, as the kitty protocol (Caps Lock and Num Lock too, not its release) and xterm write it. */
const INTERRUPT = /^(?:\[99(?::[\d:]*)?;(?:5|69|133|197)(?::[12])?(?:;[\d:]*)?u|\[27;5;99~)$/;
const isInterrupt = (text: string): boolean =>
  text === "\u0003" || (text.startsWith("\u001b") && INTERRUPT.test(text.slice(1)));
/**
 * Whether a line is half-typed once `text` went out behind one that was (`begun`) or was not. Other keys that leave none
 * (Ctrl+U, Ctrl+D, Escape, an arrow into the shell's history) still count as begun: one line of the notice too many.
 */
function lineBegunAfter(text: string, begun: boolean): boolean {
  if (isInterrupt(text)) return false;
  const end = Math.max(...LINE_ENDS.map((each) => (text.includes(each) ? text.lastIndexOf(each) + each.length : -1)));
  return end === -1 ? begun || text !== "" : end < text.length;
}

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
  #last: { readonly session: SessionInput; readonly nth: number; readonly waited: number } | null = null;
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
    this.#typing.set({ hold: null });
  }

  /**
   * The same with Ctrl+C in front of what they type, for a line whose start went out. Only while connected: written in
   * one instant with the next line, a shell can miss it and run both lines as one.
   */
  interruptAndTypeOn(): void {
    if (!this.#open()) return;
    this.typeOn();
    this.send("\u0003");
  }

  /**
   * Holds the person's input. The first reason stands: it is the one they have to look into. Only a doubt takes its place,
   * since what was written lies before what waited behind it.
   */
  #stop(why: Hold["why"], lineBegun = this.lineBegun, what: Hold["what"] = "typing"): void {
    const since = why === "unknown" ? momentNow() : null;
    const { hold: held } = this.#typing.get();
    const hold =
      held === null || (why === "unknown" && held.why !== "unknown")
        ? { why, what, longer: why === "not sent" || held?.longer === true, since, beat: held?.beat ?? false }
        : held;
    this.#typing.set({ hold, lineBegun });
    this.#timeBreak();
  }

  /**
   * Input that waited here is gone without having been written: the view it waited in was left, or its program
   * restarted, which can turn out after the view was left. The new program has no half-typed line.
   */
  lost(entries: readonly HeldEntry[], why: "left" | "restarted"): void {
    this.#lose(entries, why);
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
    return !this.held && this.#open();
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
    if (this.#open()) {
      this.pending.push(entry);
      return this.flush();
    }
    this.#wait(this.#awayMachine(), entry);
    if (!this.#links.has(this.#connection())) this.flush();
  }

  /**
   * The connection ended. The person's last input is there if a question asked behind it was answered; no other sign of
   * the core or the host says so, since output, credit and heartbeats come for what was sent before it too (#5183).
   */
  ended(): void {
    const last = this.#last;
    this.#last = null;
    if (last !== null && !last.session.arrived(last.nth)) this.unconfirmed();
  }

  /**
   * The program is lost while its terminal may get another one. It can have ended before what waited here was written, or
   * before what the page had written went out once more behind a break. The core drops both, so unanswered they may not
   * have arrived. Anything else may as well have ended the program.
   */
  programLost(): void {
    const last = this.#last;
    if (last !== null && !last.session.arrived(last.session.freshFromBreak ? last.nth : last.waited))
      this.unconfirmed();
    this.#last = null;
  }

  /**
   * The person's last input may not have arrived. It is not written again, and what waited after it is not written
   * either: the program could get a command with a hole in it.
   */
  unconfirmed(): void {
    this.#stop("unknown");
    this.#drop("unconfirmed", undefined);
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
    try {
      for (this.#dropLate(); ; this.#dropLate()) {
        const [next] = this.pending;
        if (next === undefined || !this.#write(sink, next)) break;
        this.pending.shift();
      }
    } finally {
      this.#flushing = false;
    }
    if (this.pending.length === 0) return this.#release();
    // A write the stream refused (it closed during that write) leaves input waiting like any other (#2266 review).
    this.#rewait();
  }

  /** Hands what waits to a stream that has just opened, in order; what it refuses waits for the next. */
  drainTo(sink: InputSink): void {
    this.#drain(sink);
  }

  /** Writes one input, noted in its session by when its key was pressed: a resume must not send that late either. */
  #write(sink: InputSink, entry: HeldEntry): boolean {
    const { data, person, kind, at, waited } = entry;
    const write = (): boolean => sink.write(data, person);
    const session = sessionInput.get(this.#connection());
    const { lineBegun } = this;
    const about = { kind, at, lineBegun, bytes: kind === "paste" ? sizeOf(entry) : 0 };
    const written = session === undefined ? write() : session.write(write, about, this.#notices);
    if (written && (kind === "key" || kind === "paste")) {
      if (session !== undefined) {
        const nth = session.inputs;
        const before = this.#last?.session === session ? this.#last.waited : 0;
        this.#last = { session, nth, waited: waited === true ? nth : before };
      }
      this.#typing.set({ lineBegun: lineBegunAfter(textOf(data), lineBegun) });
    }
    return written;
  }

  /** What became of input already written; when the host never got it, nothing typed behind it is sent either. */
  readonly #notices: InputNotices = {
    notSent: (lineBegun) => {
      this.#stop("not sent", lineBegun);
      // That is told now. Another terminal's input may still be on its way ahead of where the session ended.
      this.#last = null;
      this.#release();
      this.pending.length = 0;
      this.#hold?.dropped("expired", undefined);
    },
    late: () => this.#hold?.cameLate?.(),
  };

  /** Writes what waited once this view's link is proved or its machine is back; returns the cleanup for the view. */
  watch(): () => void {
    this.#timeBreak();
    const proved = this.#links.subscribe((connection, proven) => {
      if (connection !== this.#connection()) return;
      if (proven) this.flush();
      else if (this.pending.length > 0) this.#expireIn(undefined);
    });
    const lines = this.#hold?.lines.subscribe((connection) => {
      if (connection === this.#connection() && this.#awayMachine() === undefined) this.#back();
    });
    return () => {
      proved();
      lines?.();
      this.#release();
      clearTimeout(this.#aging);
      clearTimeout(this.#breaking);
    };
  }

  /** The terminal's added machine while its line is down, as last read; undefined otherwise. */
  #awayMachine(): string | undefined {
    const machine = this.#hold?.machine();
    if (machine === undefined || this.#hold?.lines.down(this.#connection(), machine) !== true) return undefined;
    return machine;
  }

  /** Input that cannot be written now waits, in the order typed; a wait drained by a reattach starts afresh. */
  #wait(machine: string | undefined, entry: HeldEntry): void {
    if (this.pending.length === 0) this.#release();
    this.#heldBytes += sizeOf(entry);
    this.pending.push({ ...entry, waited: true });
    if (this.#heldBytes > HOLD_BYTES) return this.#drop("overflow", machine);
    if (machine !== undefined || this.#sink() === null) this.#expireIn(machine);
    this.#age();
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
    // The core announces a connected machine before it reattaches that machine's viewers (#4113).
    // The old stream accepts writes in this gap but forwards them to the dead line.
    if (this.pending.length > 0 && this.#sink() !== null) this.#hold?.renewViewer?.();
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
    if (this.#heldBytes > HOLD_BYTES) return this.#drop("overflow", undefined);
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
