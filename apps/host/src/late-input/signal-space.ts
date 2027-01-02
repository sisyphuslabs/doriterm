import { encodeFrame, FrameKind, HEADER_BYTES } from "@doriface/protocol";

/**
 * How long a signal key stays behind the input in front of it. The kernel empties the terminal's input as it comes: a
 * shell that has seen the input but not read it yet then waits for a byte, and fish takes no other signal until one comes
 * (#5328).
 */
const BEFORE_MS = 50;
/** How long what follows a signal stays behind it: before that bash can still have the old line. */
const BEHIND_MS = 100;
/**
 * How long a letter stays behind another one, to go out with all that come meanwhile. A line that stood still delivers
 * what was typed letter by letter at once, and on Windows Git Bash can read such letters out of order when each is a
 * write of its own (#5837). A person's next letter comes later than this and waits for nothing.
 */
const TOGETHER_MS = 2;
/** Input as long as this is no key: a paste, or a file sent through the terminal. */
const TYPED_BYTES = 256;
const PASTE_START = "\u001b[200~";

/** Ctrl+C, Ctrl+Z and Ctrl+\\, as a terminal sends them. */
const isSignal = (byte: number | undefined): boolean => byte === 0x03 || byte === 0x1a || byte === 0x1c;

/** Nothing a program could take for a key with a meaning of its own, such as Enter: any cut of it reads the same. */
const isLetters = (payload: Uint8Array): boolean =>
  payload.length > 0 && payload.every((byte) => byte >= 0x20 && byte !== 0x7f);

interface Waiting {
  readonly bytes: Uint8Array;
  /** The terminal this is input for; undefined for anything else, which only keeps its place. */
  readonly channel: number | undefined;
  readonly signal: boolean;
  /** Typed letters, which may go out with the ones behind them. */
  readonly letters: boolean;
  readonly sent: (taken: Promise<void>) => void;
}

/** DATA frames of one terminal as one frame. */
function together(frames: readonly Uint8Array[]): Uint8Array {
  const [first] = frames;
  if (first === undefined || frames.length === 1) return first ?? new Uint8Array(0);
  const channel = new DataView(first.buffer, first.byteOffset).getUint32(0, true);
  return encodeFrame(channel, FrameKind.Data, Buffer.concat(frames.map((frame) => frame.subarray(HEADER_BYTES))));
}

/** Where the input of one terminal stands. */
interface Last {
  input: number;
  /** When letters went out, while they are its last input: whatever else the connection has sent since. */
  letters: number;
  signal: number;
}

/**
 * Sends to the core, in order, with a signal key kept apart from the input around it: a line that delivers all at once
 * what was typed one after the other takes away the time a shell needs. While one waits, everything behind it on the
 * connection waits as well, so that no answer of the core says that a key is there which is not. Letters that come all at
 * once go out together.
 */
export class SignalSpace {
  readonly #send: (bytes: Uint8Array) => Promise<void>;
  readonly #terminals = new Map<number, Last>();
  readonly #typed = new WeakMap<Uint8Array, { readonly channel: number; readonly cut: boolean }>();
  readonly #waiting: Waiting[] = [];
  /** The core did not take what was sent. */
  #failed: { readonly error: unknown } | undefined;
  /** What waits does so only for letters to come together. */
  #joining = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #whenSent: (() => void) | undefined;

  constructor(send: (bytes: Uint8Array) => Promise<void>) {
    this.#send = send;
  }

  /** Whether an input frame of this length is looked into: it has to be read whole. */
  static takes(length: number): boolean {
    return length <= TYPED_BYTES;
  }

  /** The frame is input for that terminal. `cut`: it was typed, so a signal in it is one. In a paste it is text. */
  input(channel: number, frame: Uint8Array, cut: boolean): Uint8Array {
    this.#typed.set(frame, { channel, cut });
    return frame;
  }

  /** Input for that terminal that is not looked into goes by. */
  passed(channel: number): void {
    this.#of(channel).input = performance.now();
  }

  closed(channel: number): void {
    this.#terminals.delete(channel);
  }

  async send(parts: readonly Uint8Array[]): Promise<void> {
    if (this.#failed !== undefined) throw this.#failed.error;
    await Promise.all(
      parts.flatMap((part) =>
        this.#pieces(part).map((piece) => {
          const { promise, resolve } = Promise.withResolvers<void>();
          this.#waiting.push({ ...piece, sent: resolve });
          this.#go();
          // Taken at once: the sender hands on the next letter only then, and drops what it still has as its line closes.
          if (this.#joining) resolve();
          return promise;
        }),
      ),
    );
  }

  /** Runs once nothing waits any more: at once, but behind a signal that is still on its way. */
  whenSent(run: () => void): void {
    this.#whenSent = run;
    this.#go();
  }

  /** The core is gone: nothing more is sent. */
  end(): void {
    this.#whenSent = undefined;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#joining = false;
    for (const { sent } of this.#waiting.splice(0)) sent(Promise.resolve());
  }

  #of(channel: number): Last {
    const never = Number.NEGATIVE_INFINITY;
    const last = this.#terminals.get(channel) ?? { input: never, letters: never, signal: never };
    this.#terminals.set(channel, last);
    return last;
  }

  #go(): void {
    if (this.#timer !== undefined) return;
    for (let next = this.#waiting[0]; next !== undefined; next = this.#waiting[0]) {
      const { channel, signal, letters } = next;
      const now = performance.now();
      if (channel !== undefined) {
        const last = this.#of(channel);
        const behind = Math.max(last.signal + BEHIND_MS, letters ? last.letters + TOGETHER_MS : 0);
        const wait = (signal ? last.input + BEFORE_MS : behind) - now;
        if (wait > 0) {
          this.#joining = !signal && now >= last.signal + BEHIND_MS;
          this.#timer = setTimeout(() => {
            this.#timer = undefined;
            this.#joining = false;
            this.#go();
          }, Math.ceil(wait));
          return;
        }
        if (signal) last.signal = now;
        else last.input = now;
        last.letters = letters ? now : Number.NEGATIVE_INFINITY;
      }
      const end = letters ? this.#waiting.findIndex((each) => !each.letters || each.channel !== channel) : 1;
      const going = this.#waiting.splice(0, end === -1 ? this.#waiting.length : end);
      const taken = this.#send(together(going.map(({ bytes }) => bytes)));
      // A letter's sender may have its answer already: the next one hears of it.
      taken.catch((error: unknown) => (this.#failed ??= { error }));
      for (const { sent } of going) sent(taken);
    }
    const run = this.#whenSent;
    this.#whenSent = undefined;
    run?.();
  }

  /** A typed frame cut at its signals; every other part as it is. */
  #pieces(part: Uint8Array): readonly Omit<Waiting, "sent">[] {
    const typed = this.#typed.get(part);
    const channel = typed?.channel;
    const payload = part.subarray(HEADER_BYTES);
    const whole = { bytes: part, channel, signal: false, letters: false };
    if (channel === undefined || typed?.cut !== true) return [whole];
    const kind = part[4] ?? FrameKind.Data;
    if (kind === FrameKind.Data && isLetters(payload)) return [{ ...whole, letters: true }];
    const first = payload.findIndex(isSignal);
    if (first === -1 || Buffer.from(payload).includes(PASTE_START)) return [whole];
    const pieces: Omit<Waiting, "sent">[] = [];
    for (let from = 0; from < payload.length;) {
      const signal = isSignal(payload[from]);
      const rest = payload.subarray(from);
      const length = rest.findIndex((byte) => isSignal(byte) !== signal);
      const piece = length === -1 ? rest : rest.subarray(0, length);
      pieces.push({ bytes: encodeFrame(channel, kind, piece), channel, signal, letters: false });
      from += piece.length;
    }
    return pieces;
  }
}
