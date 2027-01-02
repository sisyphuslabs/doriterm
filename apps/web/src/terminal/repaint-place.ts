/**
 * Where a core's repaint stands in its history read (#3655, #5540). A core without ordered size control ends each row of
 * a wrapped line with a line break, so the rows of a repaint are followed through the text of the read: a row goes on
 * inside its line, or begins the next one.
 */

/** A line of the read, and how far into it the repaint begins: what comes before that is above the screen. */
export interface Place {
  readonly line: number;
  readonly offset: number;
}

interface Followed {
  /** How many rows stand in the read, one after the other. */
  readonly rows: number;
  /** The line of the read the last of them stands in. */
  readonly last: number;
  /** How many of them the line they begin in takes, and what they spell of it. */
  readonly onFirst: number;
  readonly first: string;
}

/** Follows `rows` through `read` from a place. Only the last row of all may end inside its line, which has grown since. */
function follow(rows: readonly string[], read: readonly string[], { line: start, offset }: Place): Followed {
  let found: Followed = { rows: 0, last: start, onFirst: 0, first: "" };
  let [line, end, begins] = [start, offset, true];
  for (const [at, row] of rows.entries()) {
    const text = read[line];
    if (text === undefined) break;
    const from = text.indexOf(row, end);
    // The blanks at a row's end are trimmed: only those may stand between two rows of one line.
    if (from === -1 || (begins ? from > end || (row === "") !== (text === "") : text.slice(end, from).trim() !== ""))
      break;
    end = from + row.length;
    begins = text.slice(end).trim() === "";
    if (!begins && at < rows.length - 1) continue;
    const { onFirst, first } = line === start ? { onFirst: at + 1, first: text.slice(offset, end) } : found;
    found = { rows: at + 1, last: line, onFirst, first };
    line += 1;
    end = 0;
  }
  return found;
}

/** The places in `line` the repaint can begin at. A single row, a prompt, stands inside many a line: only at its start. */
function* placesIn(rows: readonly string[], read: readonly string[], line: number): Generator<Place> {
  yield { line, offset: 0 };
  const [first = "", second] = rows;
  if (first === "" || second === undefined) return;
  const text = read[line] ?? "";
  for (let offset = text.indexOf(first, 1); offset !== -1; offset = text.indexOf(first, offset + 1))
    yield { line, offset };
}

/**
 * The place the screen the reattach's first paint drew (repaint-lines.ts) has as the end of what was read: then nothing
 * was printed between the two. Its last line may have grown since, a prompt that took what was typed. Null when it is not
 * the end.
 */
export function endPlace(rows: readonly string[], read: readonly string[]): Place | null {
  let end: Place | null = null;
  if (rows.length === 0) return null;
  for (let line = Math.max(0, read.length - rows.length); line < read.length; line += 1)
    for (const place of placesIn(rows, read, line)) {
      const { rows: count, last } = follow(rows, read, place);
      if (count === rows.length && last === read.length - 1) end = place;
    }
  return end;
}

/**
 * Where the repaint begins in a read made after it was taken, which holds its place whatever was drawn over since: the
 * last place where more than the upper half of its written rows stands unbroken. An agent at work redraws the last rows
 * of its screen all the time, never the first. The last place, since an earlier one can be a print of the same view, and
 * the lines behind it would be cut; one behind the true place only shows a few lines twice. Found nowhere, it is taken to
 * stand at the end if any of its lines does there.
 */
export function placeOf(rows: readonly string[], read: readonly string[]): Place {
  const written = rows.flatMap((row, at) => (row === "" ? [] : [at]));
  const upper = (written[Math.floor(written.length / 2)] ?? 0) + 1;
  // One line, a prompt, stands anywhere.
  for (let line = read.length - 1; line >= 0 && written.length > 1; line -= 1) {
    let best: { readonly place: Place; readonly count: number } | null = null;
    for (const place of placesIn(rows, read, line)) {
      const count = follow(rows, read, place).rows;
      if (count >= upper && count >= (best?.count ?? 0)) best = { place, count };
    }
    if (best !== null) return best.place;
  }
  // Rows erased since make the read shorter, and its end is history: where nothing of the repaint stands, nothing is cut.
  const lines = joinedRows(rows, read);
  const end = Math.max(0, read.length - lines.length);
  return { line: lines.some((text, at) => text !== "" && read[end + at] === text) ? end : read.length, offset: 0 };
}

/** The rows as the lines of the read they spell out, each where the most rows go on from it; the later of two such. */
export function joinedRows(rows: readonly string[], read: readonly string[]): readonly string[] {
  const lines: string[] = [];
  for (let at = 0; at < rows.length;) {
    const rest = rows.slice(at);
    let best: Followed | null = null;
    for (let line = 0; line < read.length; line += 1)
      for (const place of at === 0 ? placesIn(rest, read, line) : [{ line, offset: 0 }]) {
        const found = follow(rest, read, place);
        if (found.rows > 0 && found.rows >= (best?.rows ?? 0)) best = found;
      }
    lines.push(best?.first ?? rest[0] ?? "");
    at += best?.onFirst ?? 1;
  }
  return lines;
}
