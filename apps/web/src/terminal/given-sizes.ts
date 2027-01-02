export interface GridSize {
  readonly cols: number;
  readonly rows: number;
}

/** A terminal stream, as far as its size goes. */
export interface ResizedStream {
  resize(cols: number, rows: number): boolean;
}

const same = (a: GridSize, b: GridSize | null | undefined): boolean => a.cols === b?.cols && a.rows === b.rows;

/** The sizes one view gave the core, and which of them the core has come to: how the view knows that it leads the pty. */
export class GivenSizes {
  /** The pty's size, as the core last named it or this view last sent it. */
  #pty: GridSize | null = null;
  /** The attach's size, then the resizes, the oldest still-unmatched one first. */
  #given: GridSize[] = [];
  /**
   * Listeners told each size the program redraws for: one this view gives the host, or another viewer's that this view's
   * grid takes to follow the pty. Not each refit a hold keeps here.
   */
  readonly #listeners = new Set<(grid: GridSize) => void>();

  onSent(listener: (grid: GridSize) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** The program redraws for this size. */
  tell(grid: GridSize): void {
    for (const listener of this.#listeners) listener(grid);
  }

  /** A new attach asks for this size: what was given on an earlier stream is over. */
  asked(size: GridSize): void {
    this.#given = [size];
  }

  send(stream: ResizedStream | null, grid: GridSize): void {
    if (stream?.resize(grid.cols, grid.rows) !== true) return;
    this.#pty = grid;
    this.#given.push(grid);
    // Forgotten as the core names them (`named`), however many are on their way; this is for a core that never does.
    if (this.#given.length > 1_000) this.#given = this.#given.slice(-1_000);
    this.tell(grid);
  }

  isPty(size: GridSize): boolean {
    return same(size, this.#pty);
  }

  isLastGiven(size: GridSize): boolean {
    return same(size, this.#given.at(-1));
  }

  /** The core says the pty has this size: which of the sizes given it is, for `named`; -1 when this view did not give it. */
  ptyIs(size: GridSize): number {
    this.#pty = size;
    return this.#given.findIndex((given) => same(given, size));
  }

  /** The core has come to that one: those given before it are behind it. It can lead at a size not given yet (-1). */
  named(matched: number): void {
    if (matched > 0) this.#given = this.#given.slice(matched);
  }

  /** Another viewer leads: the core keeps the last size this view gave, which it applies again once this view leads. */
  keepLast(): void {
    this.#given = this.#given.slice(-1);
  }
}
