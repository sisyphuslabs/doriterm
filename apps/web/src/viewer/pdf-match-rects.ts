export type PageMatch = { readonly index: number; readonly length: number; readonly current: boolean };
export type MatchRect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly current: boolean;
};

/**
 * Boxes for matches found in a page's text (its text runs joined with a space), measured with a DOM range over the
 * pdf.js text layer's spans, one span per run, relative to `page`.
 */
export function matchRects(page: HTMLElement, layer: HTMLElement, matches: readonly PageMatch[]): readonly MatchRect[] {
  const spans = [...layer.querySelectorAll<HTMLSpanElement>("span:not(.markedContent)")].filter(
    (span) => span.firstChild instanceof Text,
  );
  const origin = page.getBoundingClientRect();
  return matches.flatMap((match) => {
    let start = 0;
    for (const span of spans) {
      const text = span.firstChild instanceof Text ? span.firstChild : null;
      const length = text?.length ?? 0;
      if (text !== null && match.index < start + length) {
        const range = document.createRange();
        const from = match.index - start;
        range.setStart(text, from);
        range.setEnd(text, Math.min(length, from + match.length));
        const box = range.getBoundingClientRect();
        return [
          {
            left: box.left - origin.left,
            top: box.top - origin.top,
            width: box.width,
            height: box.height,
            current: match.current,
          },
        ];
      }
      start += length + 1;
    }
    return [];
  });
}
