import type { PDFDocumentProxy } from "pdfjs-dist";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { boxOf, findInPages, type Measure, pageText, type PdfBox, type PdfMatch, type PdfRun } from "./pdf-find.ts";

export type PdfHighlight = { readonly box: PdfBox; readonly current: boolean };

export type PdfFind = {
  readonly finding: boolean;
  readonly setFinding: (open: boolean | ((open: boolean) => boolean)) => void;
  readonly input: RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly matches: readonly PdfMatch[];
  readonly current: number;
  readonly step: (by: 1 | -1) => void;
  /** Each page's match boxes, the current one marked, for that page to draw and scroll to. */
  readonly highlights: ReadonlyMap<number, readonly PdfHighlight[]>;
};

/**
 * Glyph widths from a canvas in the face pdf.js drew the run with (registered under the run's font name), so a
 * highlight hugs the letters it covers; the style's generic family only when that face is not loaded.
 */
function canvasMeasure(): Measure {
  const context = document.createElement("canvas").getContext("2d");
  return (text, font) => {
    if (context === null) return text.length;
    const [face = "", fallback = ""] = font.split("|");
    const loaded = face !== "" && document.fonts.check(`100px "${face}"`);
    context.font = loaded ? `100px "${face}"` : `100px ${fallback || "sans-serif"}`;
    return context.measureText(text).width;
  };
}

async function readRuns(doc: PDFDocumentProxy): Promise<readonly (readonly PdfRun[])[]> {
  return Promise.all(
    Array.from({ length: doc.numPages }, async (_, index) => {
      const content = await (await doc.getPage(index + 1)).getTextContent();
      return content.items.flatMap((item): PdfRun[] =>
        "str" in item
          ? [
              {
                str: item.str,
                x: Number(item.transform[4] ?? 0),
                y: Number(item.transform[5] ?? 0),
                width: item.width,
                height: item.height,
                font: `${item.fontName}|${content.styles[item.fontName]?.fontFamily ?? ""}`,
              },
            ]
          : [],
      );
    }),
  );
}

/** Find in a PDF: reads the pages' text once Find opens, and moves to the page of the match chosen. */
export function usePdfFind(doc: PDFDocumentProxy | null, goTo: (page: number) => void): PdfFind {
  const [finding, setFinding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finding) input.current?.focus();
  }, [finding]);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const [runs, setRuns] = useState<readonly (readonly PdfRun[])[]>([]);
  useEffect(() => {
    if (doc === null || !finding || runs.length > 0) return;
    let live = true;
    const read = async () => {
      const all = await readRuns(doc);
      if (live) setRuns(all);
    };
    void read();
    return () => {
      live = false;
    };
  }, [doc, finding, runs.length]);
  const matches = useMemo(() => findInPages(runs.map(pageText), query), [runs, query]);
  const step = (by: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (current + by + matches.length) % matches.length;
    setCurrent(next);
    const match = matches[next];
    if (match !== undefined) goTo(match.page);
  };
  useEffect(() => {
    setCurrent(0);
    const first = matches[0];
    if (first !== undefined) goTo(first.page);
  }, [matches]);
  const measure = useMemo(canvasMeasure, []);
  const highlights = useMemo(() => {
    const byPage = new Map<number, PdfHighlight[]>();
    if (!finding) return byPage;
    matches.forEach((match, at) => {
      const box = boxOf(runs[match.page - 1] ?? [], match, measure);
      if (box === null) return;
      byPage.set(match.page, [...(byPage.get(match.page) ?? []), { box, current: at === current }]);
    });
    return byPage;
  }, [finding, matches, runs, current, measure]);
  return { finding, setFinding, input, query, setQuery, matches, current, step, highlights };
}
