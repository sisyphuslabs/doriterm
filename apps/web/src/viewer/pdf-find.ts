export type PdfMatch = { readonly page: number; readonly index: number; readonly length: number };

/** A page's searchable text: its non-empty text runs joined with a space, one per span of pdf.js's text layer. */
export const pageText = (runs: readonly string[]): string => runs.filter((run) => run !== "").join(" ");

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
