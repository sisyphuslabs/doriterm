const ESC = 0x1b;
const CSI = 0x5b;
const SPACE = 0x20;
const Q = 0x71;
/** The longest sequence matched here is `ESC [ Ps SP q`; a split one fits in this many carried bytes. */
const MAX_CARRY = 8;

type Event = "reset" | "explicit";

/**
 * Reads output in order and puts the configured default cursor shape right after each cursor-shape event that returns
 * the cursor to the default: DECSCUSR with no parameter or 0 (`ESC [ SP q`, `ESC [ 0 SP q`; without the space it is
 * DECLL), a soft reset (DECSTR, `ESC [ ! p`, which every attach replay starts with) or a full reset (RIS, `ESC c`). A
 * later explicit shape (`ESC [ 5 SP q`) in the output follows it and wins; a sequence split across chunks is joined.
 *
 * The shape goes in right after the reset's last byte, where the terminal has just finished a sequence, never at the
 * end of the chunk: a chunk may end inside a sequence still arriving (an image's payload, which the core sends right
 * behind its repaint when a program is part way through one), and an ESC written there would end it, leaving the rest
 * of its base64 to be drawn as text.
 */
export class CursorResets {
  #carry: Uint8Array = new Uint8Array(0);

  /** `chunk` with the shape after each reset that ends in it. `shape` is asked only then: most chunks hold no reset. */
  insert(chunk: Uint8Array, shape: () => Uint8Array): Uint8Array {
    const carried = this.#carry.length;
    // Only a sequence split across chunks needs the two joined; most chunks are read where they are.
    let bytes = chunk;
    if (carried > 0) {
      bytes = new Uint8Array(carried + chunk.length);
      bytes.set(this.#carry);
      bytes.set(chunk, carried);
    }
    const ends: number[] = [];
    let incomplete = -1;
    for (let index = bytes.indexOf(ESC); index !== -1; index = bytes.indexOf(ESC, index + 1)) {
      const [event, end] = read(bytes, index);
      if (end === null) {
        incomplete = index;
        break;
      }
      if (event === "reset") ends.push(end - carried);
    }
    this.#carry =
      incomplete === -1 || bytes.length - incomplete > MAX_CARRY ? new Uint8Array(0) : bytes.slice(incomplete);
    if (ends.length === 0) return chunk;
    const sequence = shape();
    const out = new Uint8Array(chunk.length + ends.length * sequence.length);
    let from = 0;
    let at = 0;
    for (const end of ends) {
      out.set(chunk.subarray(from, end), at);
      at += end - from;
      out.set(sequence, at);
      at += sequence.length;
      from = end;
    }
    out.set(chunk.subarray(from), at);
    return out;
  }
}

/** The event at an ESC and the index just past it, or a null end when the bytes do not hold enough to decide it. */
function read(bytes: Uint8Array, at: number): readonly [Event | null, number | null] {
  const next = bytes[at + 1];
  if (next === undefined) return [null, null];
  if (next === 0x63) return ["reset", at + 2];
  if (next !== CSI) return [null, at + 1];
  let index = at + 2;
  if (bytes[index] === 0x21) {
    const final = bytes[index + 1];
    return final === undefined ? [null, null] : [final === 0x70 ? "reset" : null, index + 2];
  }
  let digits = "";
  while (index < bytes.length && (bytes[index] ?? 0) >= 0x30 && (bytes[index] ?? 0) <= 0x39) {
    digits += String.fromCharCode(bytes[index] ?? 0x30);
    index++;
  }
  const first = bytes[index];
  if (first === undefined) return [null, null];
  if (first !== SPACE) return [null, index];
  const final = bytes[index + 1];
  if (final === undefined) return [null, null];
  if (final !== Q) return [null, index + 1];
  return [Number(digits || "0") === 0 ? "reset" : "explicit", index + 2];
}
