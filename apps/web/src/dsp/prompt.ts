import { concat } from "./reader.ts";

const ESC = 0x1b;
const encoder = new TextEncoder();
const PROMPT = encoder.encode("\x1b]133;A");
const FRAME_BEGIN = encoder.encode("\x1b[?2026h");
const FRAME_END = encoder.encode("\x1b[?2026l");
const SEQUENCES = [PROMPT, FRAME_BEGIN, FRAME_END];
const NOTHING = new Uint8Array(0);

function startsAt(data: Uint8Array, at: number, sequence: Uint8Array): boolean {
  return sequence.every((byte, offset) => data[at + offset] === byte);
}

/** The bytes at the end of `data` that may be the start of a sequence still arriving. */
function unfinished(data: Uint8Array): Uint8Array {
  const at = data.lastIndexOf(ESC);
  if (at < 0) return NOTHING;
  const tail = data.slice(at);
  return SEQUENCES.some((sequence) => tail.length < sequence.length && startsAt(sequence, 0, tail)) ? tail : NOTHING;
}

/**
 * Tells a shell's prompt mark (OSC 133;A) from one a program puts around its own message. omo writes the same mark, but
 * only inside a synchronized update (`CSI ? 2026 h` to `CSI ? 2026 l`), and a shell prints its prompt outside one. The
 * 133;C that ends omo's message cannot tell them apart: omo redraws a message's first row alone, without the C, and a
 * shell with a command typed ahead writes its C right behind the prompt.
 */
export class PromptMarks {
  #held: Uint8Array = NOTHING;
  #inFrame = false;
  #markInFrame = false;

  /** Whether `bytes` hold a shell's prompt mark. */
  read(bytes: Uint8Array): boolean {
    const data = this.#held.length === 0 ? bytes : concat(this.#held, bytes);
    let shell = false;
    for (let at = data.indexOf(ESC); at >= 0; at = data.indexOf(ESC, at + 1)) {
      if (startsAt(data, at, PROMPT)) {
        if (this.#inFrame) this.#markInFrame = true;
        else shell = true;
      } else if (startsAt(data, at, FRAME_BEGIN)) {
        this.#inFrame = true;
      } else if (startsAt(data, at, FRAME_END)) {
        this.#inFrame = false;
        this.#markInFrame = false;
      }
    }
    this.#held = unfinished(data);
    return shell;
  }

  /** A mark came inside a frame that has not ended: the program's own, or a shell's after it died while drawing. */
  get undecided(): boolean {
    return this.#markInFrame;
  }

  reset(): void {
    this.#held = NOTHING;
    this.#inFrame = false;
    this.#markInFrame = false;
  }
}
