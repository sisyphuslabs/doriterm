import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { boxOf, findInPages, pageText, type PdfBox, type PdfMatch, type PdfRun } from "./pdf-find.ts";

export type PdfFind = {
  readonly finding: boolean;
  readonly setFinding: (open: boolean | ((open: boolean) => boolean)) => void;
  readonly input: React.RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly matches: readonly PdfMatch[];
  readonly current: number;
  readonly step: (by: 1 | -1) => void;
  /** The current match's page and box, for that page to highlight and scroll to. */
  readonly highlight: { readonly page: number; readonly box: PdfBox } | null;
};

/** Find in a PDF: reads the pages' text once Find opens, and moves to the page of the match chosen. */
export function usePdfFind(doc: PDFDocumentProxy | null, goTo: (page: number) => void): PdfFind {
  const [finding, setFinding] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finding) findInput.current?.focus();
  }, [finding]);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const [runs, setRuns] = useState<readonly (readonly PdfRun[])[]>([]);
  useEffect(() => {
    if (doc === null || !finding || runs.length > 0) return;
    let live = true;
    const read = async () => {
      const all = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, index) => {
          const content = await (await doc.getPage(index + 1)).getTextContent();
          return content.items.flatMap((item): PdfRun[] =>
            "str" in item
              ? [
                  {
                    str: item.str,
                    x: item.transform[4] ?? 0,
                    y: item.transform[5] ?? 0,
                    width: item.width,
                    height: item.height,
                  },
                ]
              : [],
          );
        }),
      );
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
  }, [query, runs]);
  const chosen = finding ? matches[current] : undefined;
  const box = chosen === undefined ? null : boxOf(runs[chosen.page - 1] ?? [], chosen);
  const highlight = chosen === undefined || box === null ? null : { page: chosen.page, box };
  return { finding, setFinding, input: findInput, query, setQuery, matches, current, step, highlight };
}
