import { FIRST_PAINT_END, FIRST_PAINT_END_SET, FirstPaint, type TerminalSize } from "@doriface/client";
import { loadGhosttyCore } from "@doriface/ghostty-wasm";
import type { GhosttyCore } from "@wterm/ghostty";
import { historyLinesOf } from "./history-backfill.ts";

/**
 * The screen a reattach's first paint draws, as joined lines (#3655): the reattach's history read is cut where it
 * begins (history-backfill.ts). Fed the stream from its first byte; the paint, up to its end mark, is written into a
 * grid of its own at the stream's size and every row of it scrolled into that grid's history, so its lines are joined
 * as the view's own history is. `lines` is null for a stream that does not open with a core paint, or that closed
 * before its paint ended.
 */
export class RepaintLines {
  readonly lines: Promise<readonly string[] | null>;
  readonly #size: TerminalSize;
  readonly #load: () => Promise<GhosttyCore>;
  readonly #paint = new FirstPaint();
  readonly #chunks: Uint8Array[] = [];
  #settle: ((lines: Promise<readonly string[] | null> | null) => void) | null;

  constructor(size: TerminalSize, load: () => Promise<GhosttyCore> = () => loadGhosttyCore()) {
    this.#size = size;
    this.#load = load;
    const { promise, resolve } = Promise.withResolvers<readonly string[] | null>();
    this.lines = promise;
    this.#settle = resolve;
  }

  /** Still reading the paint: it has neither ended nor been found not to be one. */
  get reading(): boolean {
    return this.#settle !== null;
  }

  /** When this chunk ends the paint, return the offset in it where live output begins. */
  read(chunk: Uint8Array): number | null {
    if (this.#settle === null) return null;
    this.#chunks.push(chunk);
    const state = this.#paint.read(chunk);
    if (state === "none") this.#done(null);
    if (state !== "painted") return null;
    const { paint, trailing } = paintOf(this.#chunks);
    this.#done(this.#parse(paint));
    return chunk.byteLength - trailing;
  }

  /** The stream closed: a paint not ended by now never will be. */
  close(): void {
    this.#done(null);
  }

  #done(lines: Promise<readonly string[]> | null): void {
    const settle = this.#settle;
    this.#settle = null;
    this.#chunks.length = 0;
    settle?.(lines === null ? null : lines.catch(() => null));
  }

  async #parse(paint: Uint8Array): Promise<readonly string[]> {
    const { cols, rows } = this.#size;
    const grid = await this.#load();
    try {
      grid.init(cols, rows);
      grid.writeRaw(paint);
      // Margins reset, then from the bottom row a line feed per row: every row of the screen goes into history.
      grid.writeString(`\u001b[r\u001b[${rows};1H${"\n".repeat(rows)}`);
      const lines = historyLinesOf(grid, Number.POSITIVE_INFINITY);
      while (lines.at(-1) === "") lines.pop();
      return lines;
    } finally {
      grid.dispose();
    }
  }
}

/** The stream's bytes up to the end of its first paint, out of the chunks it came in. */
function paintOf(chunks: readonly Uint8Array[]): { paint: Uint8Array; trailing: number } {
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const ends = [FIRST_PAINT_END, FIRST_PAINT_END_SET].map((mark) => [indexOf(bytes, mark), mark.length] as const);
  const [at, length] = ends.filter(([index]) => index >= 0).toSorted(([a], [b]) => a - b)[0] ?? [bytes.length, 0];
  return { paint: bytes.subarray(0, at + length), trailing: bytes.length - (at + length) };
}

function indexOf(bytes: Uint8Array, mark: Uint8Array): number {
  for (let at = bytes.indexOf(mark[0] ?? 0); at >= 0; at = bytes.indexOf(mark[0] ?? 0, at + 1)) {
    if (at + mark.length > bytes.length) return -1;
    if (mark.every((byte, index) => bytes[at + index] === byte)) return at;
  }
  return -1;
}
