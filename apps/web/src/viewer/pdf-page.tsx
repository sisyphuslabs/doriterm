import { Spinner } from "@doriface/ui";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePaneResizing } from "../layout/pane-resizing.ts";
import { type MatchRect, matchRects, type PageMatch } from "./pdf-match-rects.ts";

const PAGE_ROOT_MARGIN = "100% 0px";

type Drawn =
  | { readonly phase: "idle" }
  | { readonly phase: "rendering" }
  | { readonly phase: "done" }
  | { readonly phase: "failed"; readonly reason: string };

export interface PageSize {
  readonly width: number;
  readonly height: number;
}

interface MeasuredPage extends PageSize {
  readonly doc: PDFDocumentProxy;
  readonly number: number;
}

interface LivePage {
  readonly doc: PDFDocumentProxy;
  readonly number: number;
  active: boolean;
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

function usePageVisible(target: RefObject<HTMLDivElement | null>, scrollRoot?: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const element = target.current;
    if (element === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry !== undefined) setVisible(entry.isIntersecting);
      },
      { root: scrollRoot?.current ?? null, rootMargin: PAGE_ROOT_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, scrollRoot]);
  return visible;
}

function zeroCanvas(element: HTMLCanvasElement | null): void {
  if (element === null) return;
  element.width = 0;
  element.height = 0;
}

/**
 * One page as a white sheet sized by the live zoom; it rasterizes only while near the viewport (or holding the active
 * Find match) and releases its canvas and pdf.js page resources when evicted while keeping its placeholder dimensions.
 * Over the canvas sits pdf.js's transparent text layer, scaled with the sheet, for both text selection and Find boxes.
 */
export function PdfPage({
  doc,
  number,
  factor,
  matches,
  defaultSize = null,
  scrollRoot,
}: {
  readonly doc: PDFDocumentProxy;
  readonly number: number;
  readonly factor: number;
  readonly matches: readonly PageMatch[];
  readonly defaultSize?: PageSize | null;
  readonly scrollRoot?: RefObject<Element | null>;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const livePageRef = useRef<LivePage | null>(null);
  const visible = usePageVisible(sheet, scrollRoot);
  const hasCurrentMatch = matches.some((match) => match.current);
  const active = visible || hasCurrentMatch;
  const [drawn, setDrawn] = useState<Drawn>(() => (active ? { phase: "rendering" } : { phase: "idle" }));
  const [measured, setMeasured] = useState<MeasuredPage | null>(null);
  const [laidOut, setLaidOut] = useState(0);
  const [rects, setRects] = useState<readonly MatchRect[]>([]);
  const raster = useRasterFactor(factor);

  // Declared before the eviction effect so active render/text tasks cancel before the page and canvas are released.
  useEffect(() => {
    if (!active) return;
    let renderTask: { cancel(): void } | null = null;
    let textTask: { cancel(): void } | null = null;
    let offscreen: HTMLCanvasElement | null = null;
    let current = true;
    const draw = async () => {
      const [page, { TextLayer }] = await Promise.all([doc.getPage(number), import("pdfjs-dist")]);
      const shown = canvas.current;
      const text = layer.current;
      if (!current || shown === null || text === null) {
        const live = livePageRef.current;
        if (live === null || !live.active || live.doc !== doc || live.number !== number) page.cleanup();
        return;
      }
      pageRef.current = page;
      const unit = page.getViewport({ scale: 1 });
      setMeasured({ doc, number, width: unit.width, height: unit.height });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: raster * ratio });
      offscreen = document.createElement("canvas");
      offscreen.width = viewport.width;
      offscreen.height = viewport.height;
      const rendering = page.render({ canvas: offscreen, viewport });
      renderTask = rendering;
      const glyphs = document.createElement("div");
      const textLayer = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: glyphs,
        viewport: page.getViewport({ scale: raster }),
      });
      textTask = textLayer;
      await Promise.all([rendering.promise, textLayer.render()]);
      if (!current) return;
      shown.width = offscreen.width;
      shown.height = offscreen.height;
      shown.getContext("2d")?.drawImage(offscreen, 0, 0);
      zeroCanvas(offscreen);
      text.style.setProperty("--min-font-size", glyphs.style.getPropertyValue("--min-font-size") || "1");
      text.replaceChildren(...glyphs.childNodes);
      setDrawn({ phase: "done" });
      setLaidOut((n) => n + 1);
    };
    draw()
      .catch((error: unknown) => {
        if (!current || (error instanceof Error && error.name === "RenderingCancelledException")) return;
        setDrawn({ phase: "failed", reason: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => {
        zeroCanvas(offscreen);
      });
    return () => {
      current = false;
      renderTask?.cancel();
      textTask?.cancel();
      zeroCanvas(offscreen);
    };
  }, [doc, number, raster, active]);

  // Evict backing canvas, text layer, and pdf.js page state when off-screen, unmounted, or switching documents.
  // `raster` is intentionally excluded so zooming redraws off-screen without blanking the visible page.
  useEffect(() => {
    if (!active) {
      setDrawn({ phase: "idle" });
      return;
    }
    const token: LivePage = { doc, number, active: true };
    livePageRef.current = token;
    setDrawn({ phase: "rendering" });
    return () => {
      token.active = false;
      if (livePageRef.current === token) livePageRef.current = null;
      zeroCanvas(canvas.current);
      layer.current?.replaceChildren();
      const loaded = pageRef.current;
      pageRef.current = null;
      loaded?.cleanup();
    };
  }, [doc, number, active]);

  // pdf.js sizes the text layer's glyphs by this variable, so the layer follows the sheet's live zoom.
  useLayoutEffect(() => layer.current?.style.setProperty("--total-scale-factor", String(factor)), [factor]);
  useLayoutEffect(() => {
    const page = sheet.current;
    const text = layer.current;
    setRects(!active || page === null || text === null || matches.length === 0 ? [] : matchRects(page, text, matches));
  }, [active, matches, laidOut, factor]);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [rects]);
  const size = measured !== null && measured.doc === doc && measured.number === number ? measured : defaultSize;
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
      <div ref={layer} className="pdf-text-layer" />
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
