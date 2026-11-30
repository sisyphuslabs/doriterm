import { Spinner } from "@doriface/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type MatchRect, matchRects, type PageMatch } from "./pdf-match-rects.ts";
import "./pdf-text-layer.css";

type Drawn =
  | { readonly phase: "rendering"; readonly width: number | null; readonly height: number | null }
  | { readonly phase: "done" }
  | { readonly phase: "failed"; readonly reason: string };

/**
 * One page as a white sheet; until it is drawn it holds its size with a spinner, and a failed page says why. Under the
 * canvas sits pdf.js's invisible text layer, built from the same viewport, so find boxes are measured on its glyphs.
 */
export function PdfPage({
  doc,
  number,
  factor,
  matches,
}: {
  readonly doc: PDFDocumentProxy;
  readonly number: number;
  readonly factor: number;
  readonly matches: readonly PageMatch[];
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<Drawn>({ phase: "rendering", width: null, height: null });
  const [laidOut, setLaidOut] = useState(0);
  const [rects, setRects] = useState<readonly MatchRect[]>([]);
  useEffect(() => {
    let task: { cancel(): void } | null = null;
    let current = true;
    const draw = async () => {
      const page = await doc.getPage(number);
      const element = canvas.current;
      const text = layer.current;
      if (!current || element === null || text === null) return;
      const css = page.getViewport({ scale: factor });
      setDrawn({ phase: "rendering", width: css.width, height: css.height });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: factor * ratio });
      element.width = viewport.width;
      element.height = viewport.height;
      element.style.width = `${css.width}px`;
      element.style.height = `${css.height}px`;
      const rendering = page.render({ canvas: element, viewport });
      task = rendering;
      const { TextLayer } = await import("pdfjs-dist");
      text.replaceChildren();
      text.style.setProperty("--total-scale-factor", String(factor));
      await Promise.all([
        rendering.promise,
        new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: css }).render(),
      ]);
      if (!current) return;
      setDrawn({ phase: "done" });
      setLaidOut((n) => n + 1);
    };
    draw().catch((error: unknown) => {
      if (!current || (error instanceof Error && error.name === "RenderingCancelledException")) return;
      setDrawn({ phase: "failed", reason: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      current = false;
      task?.cancel();
    };
  }, [doc, number, factor]);
  useLayoutEffect(() => {
    const page = sheet.current;
    const text = layer.current;
    setRects(page === null || text === null || matches.length === 0 ? [] : matchRects(page, text, matches));
  }, [matches, laidOut]);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [rects]);
  const sized = drawn.phase === "rendering" && drawn.width !== null;
  return (
    <div
      ref={sheet}
      data-page={number}
      aria-label={`Page ${number}`}
      aria-busy={drawn.phase === "rendering"}
      className="relative mx-auto shrink-0 overflow-hidden rounded-sm bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12)]"
      style={sized ? { width: drawn.width ?? undefined, height: drawn.height ?? undefined } : undefined}
    >
      <canvas ref={canvas} className={drawn.phase === "done" ? "block" : "invisible block"} />
      <div ref={layer} aria-hidden className="pdf-text-layer pointer-events-none" />
      {drawn.phase === "rendering" ? (
        <span className="absolute inset-0 grid place-items-center text-neutral-500">
          <Spinner />
        </span>
      ) : drawn.phase === "failed" ? (
        <p role="alert" className="absolute inset-x-4 top-4 text-sm text-neutral-700">
          Page {number} could not be drawn: {drawn.reason}
        </p>
      ) : null}
      {rects.map((rect) => (
        <span
          key={`${rect.left}:${rect.top}`}
          ref={rect.current ? mark : undefined}
          data-slot={rect.current ? "pdf-find-current" : "pdf-find-match"}
          aria-hidden
          className={
            rect.current
              ? "pointer-events-none absolute rounded-[2px] bg-pdf-match-current outline outline-1 outline-pdf-match-edge"
              : "pointer-events-none absolute rounded-[2px] bg-pdf-match"
          }
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      ))}
    </div>
  );
}
