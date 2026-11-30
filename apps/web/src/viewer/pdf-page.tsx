import { Spinner } from "@doriface/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import type { PdfBox } from "./pdf-find.ts";

type Drawn =
  | { readonly phase: "rendering"; readonly width: number | null; readonly height: number | null }
  | { readonly phase: "done" }
  | { readonly phase: "failed"; readonly reason: string };

/** One page as a white sheet; until it is drawn it holds its size with a spinner, and a failed page says why. */
export function PdfPage({
  doc,
  number,
  factor,
  highlight,
}: {
  readonly doc: PDFDocumentProxy;
  readonly number: number;
  readonly factor: number;
  readonly highlight: PdfBox | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<Drawn>({ phase: "rendering", width: null, height: null });
  const [pageHeight, setPageHeight] = useState<number | null>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [highlight, pageHeight]);
  useEffect(() => {
    let task: { cancel(): void } | null = null;
    let current = true;
    const draw = async () => {
      const page = await doc.getPage(number);
      const element = canvas.current;
      if (!current || element === null) return;
      const css = page.getViewport({ scale: factor });
      setPageHeight(page.getViewport({ scale: 1 }).height);
      setDrawn({ phase: "rendering", width: css.width, height: css.height });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: factor * ratio });
      element.width = viewport.width;
      element.height = viewport.height;
      element.style.width = `${css.width}px`;
      element.style.height = `${css.height}px`;
      const rendering = page.render({ canvas: element, viewport });
      task = rendering;
      await rendering.promise;
      if (current) setDrawn({ phase: "done" });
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
  const sized = drawn.phase === "rendering" && drawn.width !== null;
  return (
    <div
      data-page={number}
      aria-label={`Page ${number}`}
      aria-busy={drawn.phase === "rendering"}
      className="relative mx-auto shrink-0 overflow-hidden rounded-sm bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12)]"
      style={sized ? { width: drawn.width ?? undefined, height: drawn.height ?? undefined } : undefined}
    >
      <canvas ref={canvas} className={drawn.phase === "done" ? "block" : "invisible block"} />
      {drawn.phase === "rendering" ? (
        <span className="absolute inset-0 grid place-items-center text-neutral-500">
          <Spinner />
        </span>
      ) : drawn.phase === "failed" ? (
        <p role="alert" className="absolute inset-x-4 top-4 text-sm text-neutral-700">
          Page {number} could not be drawn: {drawn.reason}
        </p>
      ) : null}
      {highlight !== null && pageHeight !== null ? (
        <span
          ref={mark}
          data-slot="pdf-find-current"
          aria-hidden
          className="pointer-events-none absolute rounded-[2px] bg-selection mix-blend-multiply outline outline-1 outline-ring"
          style={{
            left: highlight.x * factor,
            top: (pageHeight - highlight.y - highlight.height) * factor,
            width: highlight.width * factor,
            height: highlight.height * factor,
          }}
        />
      ) : null}
    </div>
  );
}
