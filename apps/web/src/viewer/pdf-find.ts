export type PdfMatch = { readonly page: number; readonly index: number; readonly length: number };

/** A run of text on a page and its box in PDF units (origin bottom-left), as pdf.js reports it. */
export type PdfRun = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** `<pdf.js face name>|<generic family>` the run is drawn in, for measuring part of it. */
  readonly font: string;
};

/** The drawn width of `text` in `font`, in any unit; only ratios within one run are used. */
export type Measure = (text: string, font: string) => number;

const byCount: Measure = (text) => text.length;

/** A box in PDF units to draw a highlight over. */
export type PdfBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** A page's searchable text: its runs joined with a space, as `boxOf` expects. */
export const pageText = (runs: readonly PdfRun[]): string => runs.map((run) => run.str).join(" ");

/** Every case-insensitive match of `query` in the pages' text, in reading order; pages are 1-based. */
export function findInPages(pages: readonly string[], query: string): readonly PdfMatch[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return pages.flatMap((text, at) => {
    const haystack = text.toLowerCase();
    const found: PdfMatch[] = [];
    for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + needle.length))
      found.push({ page: at + 1, index, length: needle.length });
    return found;
  });
}

/**
 * Where a match starts on its page: the run it begins in, narrowed to its characters by their drawn width (`measure`,
 * the share of the run's own width that the prefix and the match take), so the box hugs the glyphs.
 */
export function boxOf(runs: readonly PdfRun[], match: PdfMatch, measure: Measure = byCount): PdfBox | null {
  let start = 0;
  for (const run of runs) {
    const end = start + run.str.length;
    if (match.index < end && run.str.length > 0) {
      const from = match.index - start;
      const to = Math.min(run.str.length, from + match.length);
      const whole = measure(run.str, run.font) || run.str.length;
      const scale = run.width / whole;
      const left = measure(run.str.slice(0, from), run.font) * scale;
      const width = measure(run.str.slice(from, to), run.font) * scale;
      return { x: run.x + left, y: run.y, width, height: run.height };
    }
    start = end + 1;
  }
  return null;
}
