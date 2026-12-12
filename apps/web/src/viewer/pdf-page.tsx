import { Spinner } from "@doriface/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePaneResizing } from "../layout/pane-resizing.ts";
import { type MatchRect, matchRects, type PageMatch } from "./pdf-match-rects.ts";

type Drawn =
  | { readonly phase: "rendering" }
  | { readonly phase: "done" }
  | { readonly phase: "failed"; readonly reason: string };

interface PageSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The zoom a page is rastered at: `factor`, except while a divider drag resizes the pane, when the raster drawn before
 * it is kept and stretched to the live size; it is drawn again once, at the final zoom, when the drag ends (#3395).
 */
function useRasterFactor(factor: number): number {
  const resizing = usePaneResizing();
  const [raster, setRaster] = useState(factor);
  if (!resizing && raster !== factor) setRaster(factor);
  return resizing ? raster : factor;
}

/**
 * One page as a white sheet sized by the live zoom; until it is first drawn it holds its size with a spinner, and a
 * failed page says why. A new raster is drawn off screen and copied in whole, so the page never blanks while it is
 * redrawn. Under the canvas sits pdf.js's invisible text layer, scaled with the sheet, so find boxes are measured on its
 * glyphs.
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
  const [drawn, setDrawn] = useState<Drawn>({ phase: "rendering" });
  const [size, setSize] = useState<PageSize | null>(null);
  const [laidOut, setLaidOut] = useState(0);
  const [rects, setRects] = useState<readonly MatchRect[]>([]);
  const raster = useRasterFactor(factor);
  useEffect(() => {
    let task: { cancel(): void } | null = null;
    let current = true;
    const draw = async () => {
      const page = await doc.getPage(number);
      const shown = canvas.current;
      const text = layer.current;
      if (!current || shown === null || text === null) return;
      const unit = page.getViewport({ scale: 1 });
      setSize({ width: unit.width, height: unit.height });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: raster * ratio });
      const offscreen = document.createElement("canvas");
      offscreen.width = viewport.width;
      offscreen.height = viewport.height;
      const rendering = page.render({ canvas: offscreen, viewport });
      task = rendering;
      const { TextLayer } = await import("pdfjs-dist");
      const glyphs = document.createElement("div");
      await Promise.all([
        rendering.promise,
        new TextLayer({
          textContentSource: page.streamTextContent(),
          container: glyphs,
          viewport: page.getViewport({ scale: raster }),
        }).render(),
      ]);
      if (!current) return;
      shown.width = offscreen.width;
      shown.height = offscreen.height;
      shown.getContext("2d")?.drawImage(offscreen, 0, 0);
      text.style.setProperty("--min-font-size", glyphs.style.getPropertyValue("--min-font-size") || "1");
      text.replaceChildren(...glyphs.childNodes);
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
  }, [doc, number, raster]);
  // pdf.js sizes the text layer's glyphs by this variable, so the layer follows the sheet's live zoom.
  useLayoutEffect(() => layer.current?.style.setProperty("--total-scale-factor", String(factor)), [factor]);
  useLayoutEffect(() => {
    const page = sheet.current;
    const text = layer.current;
    setRects(page === null || text === null || matches.length === 0 ? [] : matchRects(page, text, matches));
  }, [matches, laidOut, factor]);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [rects]);
  const box = size === null ? undefined : { width: size.width * factor, height: size.height * factor };
  return (
    <div
      ref={sheet}
      data-page={number}
      aria-label={`Page ${number}`}
      aria-busy={drawn.phase === "rendering"}
      className="relative mx-auto shrink-0 overflow-hidden rounded-sm bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12)]"
      style={box}
    >
      <canvas ref={canvas} className={drawn.phase === "done" ? "block size-full" : "invisible block size-full"} />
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
