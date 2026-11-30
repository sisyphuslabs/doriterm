import type { PDFDocumentProxy } from "pdfjs-dist";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { findInPages, pageText, type PdfMatch } from "./pdf-find.ts";
import type { PageMatch } from "./pdf-match-rects.ts";

export type PdfFind = {
  readonly finding: boolean;
  readonly setFinding: (open: boolean | ((open: boolean) => boolean)) => void;
  readonly input: RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly matches: readonly PdfMatch[];
  readonly current: number;
  readonly step: (by: 1 | -1) => void;
  /** Each page's matches as offsets into its text, the current one marked, for that page to draw and scroll to. */
  readonly byPage: ReadonlyMap<number, readonly PageMatch[]>;
};

async function readPages(doc: PDFDocumentProxy): Promise<readonly string[]> {
  return Promise.all(
    Array.from({ length: doc.numPages }, async (_, index) => {
      const content = await (await doc.getPage(index + 1)).getTextContent();
      return pageText(content.items.map((item) => ("str" in item ? item.str : "")));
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
  const [texts, setTexts] = useState<readonly string[]>([]);
  useEffect(() => {
    if (doc === null || !finding || texts.length > 0) return;
    let live = true;
    const read = async () => {
      const all = await readPages(doc);
      if (live) setTexts(all);
    };
    void read();
    return () => {
      live = false;
    };
  }, [doc, finding, texts.length]);
  const matches = useMemo(() => findInPages(texts, query), [texts, query]);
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
  const byPage = useMemo(() => {
    const pages = new Map<number, PageMatch[]>();
    if (!finding) return pages;
    matches.forEach((match, at) => {
      const mark = { index: match.index, length: match.length, current: at === current };
      pages.set(match.page, [...(pages.get(match.page) ?? []), mark]);
    });
    return pages;
  }, [finding, matches, current]);
  return { finding, setFinding, input, query, setQuery, matches, current, step, byPage };
}
