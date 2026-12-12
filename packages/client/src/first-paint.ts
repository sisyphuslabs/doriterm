/**
 * The core's first paint of a terminal on an attach (herdr-core 0.1.22+): it opens with CAN and a soft reset
 * (`CAN ESC [ ! p`) and closes with win32-input-mode as the terminal has it (`ESC [ ? 9001 l`, or `ESC [ ? 9001 h` on
 * Windows, where ConPTY turns the mode on, #3192) after the screen, its cursor, its colors and its title; live output
 * follows it on the same stream. hc sends no frame of its own at the paint's end, so these are the only marks of where
 * it ends. hc.integration.test.ts pins both on the real core.
 */
export const FIRST_PAINT_START = Uint8Array.of(0x18, 0x1b, 0x5b, 0x21, 0x70);
/** The end mark with the mode reset, as a Linux or macOS core writes it. */
export const FIRST_PAINT_END = Uint8Array.of(0x1b, 0x5b, 0x3f, 0x39, 0x30, 0x30, 0x31, 0x6c);
/** The end mark with the mode set, as a Windows core writes it. */
export const FIRST_PAINT_END_SET = Uint8Array.of(0x1b, 0x5b, 0x3f, 0x39, 0x30, 0x30, 0x31, 0x68);

/** Where a stream read from its start is: before knowing, not a core paint, inside the paint, or past its end. */
export type FirstPaintState = "unknown" | "none" | "painting" | "painted";

/** Reads a stream from its first byte, in chunks cut anywhere, and says whether a core's first paint is still coming. */
export class FirstPaint {
  #state: FirstPaintState = "unknown";
  /** The stream's first bytes while fewer than the start mark; then the end of the last chunk, for a split end mark. */
  #carry: Uint8Array = new Uint8Array(0);

  get state(): FirstPaintState {
    return this.#state;
  }

  /** Reads the next chunk of the stream and returns where it is now. */
  read(chunk: Uint8Array): FirstPaintState {
    if (this.#state === "none" || this.#state === "painted" || chunk.byteLength === 0) return this.#state;
    const bytes = joined(this.#carry, chunk);
    if (this.#state === "unknown") {
      const head = bytes.subarray(0, FIRST_PAINT_START.length);
      if (!head.every((byte, index) => byte === FIRST_PAINT_START[index])) return this.#settle("none");
      if (head.length < FIRST_PAINT_START.length) {
        this.#carry = bytes.slice();
        return this.#state;
      }
      this.#state = "painting";
    }
    if (indexOf(bytes, FIRST_PAINT_END) >= 0 || indexOf(bytes, FIRST_PAINT_END_SET) >= 0) {
      return this.#settle("painted");
    }
    this.#carry = bytes.slice(Math.max(0, bytes.length - (FIRST_PAINT_END.length - 1)));
    return this.#state;
  }

  #settle(state: FirstPaintState): FirstPaintState {
    this.#state = state;
    this.#carry = new Uint8Array(0);
    return state;
  }
}

function joined(head: Uint8Array, tail: Uint8Array): Uint8Array {
  if (head.length === 0) return tail;
  const out = new Uint8Array(head.length + tail.length);
  out.set(head);
  out.set(tail, head.length);
  return out;
}

function indexOf(bytes: Uint8Array, mark: Uint8Array): number {
  for (
    let at = bytes.indexOf(mark[0] ?? 0);
    at >= 0 && at + mark.length <= bytes.length;
    at = bytes.indexOf(mark[0] ?? 0, at + 1)
  ) {
    if (mark.every((byte, index) => bytes[at + index] === byte)) return at;
  }
  return -1;
}
