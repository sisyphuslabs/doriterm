const encoder = new TextEncoder();
/** Every form begins with the cancel, which other output hardly ever holds. */
const CANCEL = 0x18;

/** What stands around the words, by the version of the core, seen in the output of each. */
const FORMS = [
  // herdr-core 0.1.23
  ["\u0018\r\u001b[0m\u001b[2K", ""],
  // 0.1.21 and 0.1.22. Older ones write it without the cancel in front, as any program writes a line: not read.
  ["\u0018\r\n", "\r\n"],
].map(([before = "", after = ""]) => ({ before: encoder.encode(before), after: encoder.encode(after) }));
/** What it writes instead into a terminal too narrow for the sentence (0.1.23): from 11 columns, from 4, below. */
const SHORT = ["[line lost]", "lost", "!"].map((words) => encoder.encode(words));
const LONGEST_FORM = Math.max(...FORMS.map(({ before, after }) => before.byteLength + after.byteLength));

const standsAt = (bytes: Uint8Array, at: number, part: Uint8Array): boolean =>
  part.every((byte, i) => bytes[at + i] === byte);

/** Where the last of `texts` ends in `bytes`, or -1. */
function endOfLast(bytes: Uint8Array, texts: readonly Uint8Array[]): number {
  for (let at = bytes.lastIndexOf(CANCEL); at !== -1; at = at === 0 ? -1 : bytes.lastIndexOf(CANCEL, at - 1)) {
    for (const { before, after } of FORMS) {
      if (!standsAt(bytes, at, before)) continue;
      const from = at + before.byteLength;
      const words = texts.find((text) => standsAt(bytes, from, text) && standsAt(bytes, from + text.byteLength, after));
      if (words !== undefined) return from + words.byteLength + after.byteLength;
    }
  }
  return -1;
}

/**
 * Finds what the core this page is connected to writes into a viewer the moment its line to the terminal's machine
 * breaks. The core sends it in a frame of its own, but the host may bundle that with others, so it can stand anywhere in
 * what arrives, or come in two parts. Nothing marks it as the core's: a program can print the same, so whoever reads this
 * must do no harm then.
 */
export class LineLostReader {
  /** The end of what was read so far, as long as a sentence can be that has begun in it. */
  #tail = new Uint8Array(0);

  /** `"last"`: the output ends with it. `"earlier"`: the terminal has gone on since, as with the repaint over a new line. */
  read(output: Uint8Array, machine: string): "last" | "earlier" | null {
    const words = encoder.encode(`[line to ${machine} lost; reconnecting...]`);
    const bytes = new Uint8Array(this.#tail.byteLength + output.byteLength);
    bytes.set(this.#tail);
    bytes.set(output, this.#tail.byteLength);
    const end = endOfLast(bytes, [words, ...SHORT]);
    this.#tail = bytes.slice(Math.max(end, 0, bytes.byteLength - (words.byteLength + LONGEST_FORM - 1)));
    if (end === -1) return null;
    return end === bytes.byteLength ? "last" : "earlier";
  }
}
