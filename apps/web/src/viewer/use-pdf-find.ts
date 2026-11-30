import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { findInPages, type PdfMatch } from "./pdf-find.ts";

export type PdfFind = {
  readonly finding: boolean;
  readonly setFinding: (open: boolean | ((open: boolean) => boolean)) => void;
  readonly input: React.RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly matches: readonly PdfMatch[];
  readonly current: number;
  readonly step: (by: 1 | -1) => void;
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
  const [texts, setTexts] = useState<readonly string[]>([]);
  useEffect(() => {
    if (doc === null || !finding || texts.length > 0) return;
    let live = true;
    const read = async () => {
      const all = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, index) => {
          const content = await (await doc.getPage(index + 1)).getTextContent();
          return content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
        }),
      );
      if (live) setTexts(all);
    };
    void read();
    return () => {
      live = false;
    };
  }, [doc, finding, texts.length]);
  const matches = findInPages(texts, query);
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
  }, [query, texts]);
  return { finding, setFinding, input: findInput, query, setQuery, matches, current, step };
}
