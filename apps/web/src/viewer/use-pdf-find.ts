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

const EMPTY_TEXTS: readonly string[] = [];

/** Find in a PDF: reads the pages' text once Find opens, and moves to the page of the match chosen. */
export function usePdfFind(doc: PDFDocumentProxy | null, goTo: (page: number) => void): PdfFind {
  const [finding, setFinding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finding) input.current?.focus();
  }, [finding]);
  const [query, updateQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const setQuery = (value: string) => {
    if (value === query) return;
    updateQuery(value);
    setCurrent(0);
  };
  const [cache, setCache] = useState<{
    readonly doc: PDFDocumentProxy;
    readonly texts: readonly string[];
  } | null>(null);
  const texts = doc !== null && cache?.doc === doc ? cache.texts : EMPTY_TEXTS;
  useEffect(() => {
    setCurrent(0);
  }, [doc]);
  useEffect(() => {
    if (doc === null) {
      setCache(null);
      return;
    }
    if (!finding || cache?.doc === doc) return;
    let live = true;
    const read = async () => {
      const all = await readPages(doc);
      if (live) setCache({ doc, texts: all });
    };
    read().catch(() => {
      if (live) setCache({ doc, texts: EMPTY_TEXTS });
    });
    return () => {
      live = false;
    };
  }, [doc, finding, cache?.doc]);
  const matches = useMemo(() => findInPages(texts, query), [texts, query]);
  const step = (by: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (current + by + matches.length) % matches.length;
    setCurrent(next);
    const match = matches[next];
    if (match !== undefined) goTo(match.page);
  };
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
