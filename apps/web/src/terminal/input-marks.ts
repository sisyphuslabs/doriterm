import { encodeInputMark, INPUT_PIECE_BYTES, type InputMark } from "@doriface/protocol";

/** More inputs than can wait for the host's word at once. */
const KEPT = 20_000;

/** A mark's frame and the input it belongs to: they go out in one write. */
export interface MarkedPiece {
  readonly mark: Uint8Array;
  readonly bytes: Uint8Array;
}

export interface Typed extends Pick<InputMark, "core" | "at" | "paste" | "behindPaste" | "behindUpload"> {
  /** Whether a line was half-typed in this terminal before it. */
  readonly lineBegun: boolean;
  /** Its number in the session (SessionInput.inputs). */
  readonly nth: number;
}

export interface Sent {
  readonly nth: number;
  readonly first: number;
  readonly last: number;
  readonly paste: boolean;
  readonly lineBegun: boolean;
  /** A paste between the marks of paste mode, whose last piece holds the end mark. */
  readonly bracketed: boolean;
  /** When it was written (`performance.now()`). */
  readonly writtenAt: number;
}

/** What became of the input of a stream whose host refused it from some number on. */
export interface Refused {
  /** The number in the session of the first input that was refused, whole or in part. */
  readonly nth: number;
  /** The beginning of the line that was refused did arrive, by keys or by a paste. */
  readonly started: boolean;
  readonly what: "typing" | "paste";
  /** For a paste: its first number, and how many of its bytes were typed. */
  readonly paste: { readonly first: number; readonly typedBytes: number } | undefined;
  /** A paste that began in paste mode was cut: the program takes all that follows for more of it, until its end mark. */
  readonly pasteOpen: boolean;
}

const LF = 0x0a;
const CR = 0x0d;
const PASTE_START = new TextEncoder().encode("\u001b[200~");

/** Numbers one stream's input for the host, and says afterwards what a refusal means. It never keeps the text. */
export class InputMarks {
  readonly #channel: number;
  #next = 0;
  #sent: Sent[] = [];

  constructor(channel: number) {
    this.#channel = channel;
  }

  /** What a host may still refuse, oldest first. */
  get sent(): readonly Sent[] {
    return this.#sent;
  }

  pieces(bytes: Uint8Array, { lineBegun, nth, ...typed }: Typed): readonly MarkedPiece[] {
    const breaks = typed.paste && (bytes.includes(LF) || bytes.includes(CR));
    const first = this.#next;
    const pieces: MarkedPiece[] = [];
    for (let from = 0; from < bytes.byteLength; from += INPUT_PIECE_BYTES) {
      const mark = encodeInputMark(this.#channel, { ...typed, breaks, n: this.#next });
      pieces.push({ mark, bytes: bytes.subarray(from, from + INPUT_PIECE_BYTES) });
      this.#next += 1;
    }
    if (pieces.length === 0) return pieces;
    this.#sent.push({
      nth,
      first,
      last: this.#next - 1,
      paste: typed.paste,
      lineBegun,
      bracketed: typed.paste && PASTE_START.every((byte, i) => bytes[i] === byte),
      writtenAt: performance.now(),
    });
    if (this.#sent.length > KEPT) this.#sent.shift();
    return pieces;
  }

  /** Forgets the oldest inputs for as long as `typed` says that no host will refuse them any more. */
  settle(typed: (sent: Sent) => boolean): void {
    const left = this.#sent.findIndex((sent) => !typed(sent));
    this.#sent.splice(0, left === -1 ? Infinity : left);
  }

  /** The host typed every input before `from` and none from there on. Undefined for a number not known here. */
  refused(from: number): Refused | undefined {
    const cut = this.#sent.find(({ first, last }) => first <= from && from <= last);
    if (cut === undefined) return undefined;
    const typedBytes = (from - cut.first) * INPUT_PIECE_BYTES;
    return {
      nth: cut.nth,
      started: cut.lineBegun || typedBytes > 0,
      what: cut.paste ? "paste" : "typing",
      paste: cut.paste ? { first: cut.first, typedBytes } : undefined,
      pasteOpen: cut.bracketed && typedBytes > 0,
    };
  }
}
