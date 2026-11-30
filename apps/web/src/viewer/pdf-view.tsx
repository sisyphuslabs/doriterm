import { Button } from "@doriface/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { ViewerHeader } from "./viewer-header.tsx";
import { formatSize } from "./viewer-kind.ts";
import { effectiveFactor, percent, stepZoom } from "./viewer-zoom.ts";

type PdfDocument = PDFDocumentProxy;

async function openPdf(data: Uint8Array): Promise<PdfDocument> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
}

export const clampPage = (page: number, pages: number): number => Math.min(Math.max(1, page), Math.max(1, pages));

function Page({
  doc,
  number,
  factor,
}: {
  readonly doc: PdfDocument;
  readonly number: number;
  readonly factor: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: { cancel(): void } | null = null;
    let current = true;
    const draw = async () => {
      const page = await doc.getPage(number);
      const element = canvas.current;
      if (!current || element === null) return;
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: factor * ratio });
      element.width = viewport.width;
      element.height = viewport.height;
      element.style.width = `${viewport.width / ratio}px`;
      element.style.height = `${viewport.height / ratio}px`;
      task = page.render({ canvas: element, viewport });
    };
    void draw();
    return () => {
      current = false;
      task?.cancel();
    };
  }, [doc, number, factor]);
  return (
    <canvas
      ref={canvas}
      data-page={number}
      aria-label={`Page ${number}`}
      className="mx-auto block rounded-sm bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12)]"
    />
  );
}

/** A PDF read in place: white pages in both themes, "Page N of M" in the header, keys and controls to page (screen 5). */
export function PdfView({
  path,
  where,
  data,
  size,
}: {
  readonly path: string;
  readonly where: string;
  readonly data: Uint8Array;
  readonly size: number;
}) {
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [factor, setFactor] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    openPdf(data).then(
      (opened) => current && setDoc(opened),
      (error: unknown) => current && setFailed(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      current = false;
    };
  }, [data]);
  const pages = doc?.numPages ?? 0;
  const goTo = (next: number) => {
    const target = clampPage(next, pages);
    setPage(target);
    scroller.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" });
  };
  const onScroll = () => {
    const box = scroller.current;
    if (box === null) return;
    const top = box.getBoundingClientRect().top;
    const shown = [...box.querySelectorAll<HTMLCanvasElement>("[data-page]")].findLast(
      (canvas) => canvas.getBoundingClientRect().top - top <= box.clientHeight / 2,
    );
    if (shown !== undefined) setPage(Number(shown.dataset["page"]));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const command = event.metaKey || event.ctrlKey;
    const action: Record<string, () => void> = {
      PageDown: () => goTo(page + 1),
      PageUp: () => goTo(page - 1),
      Home: () => goTo(1),
      End: () => goTo(pages),
      ...(command
        ? {
            "=": () => setFactor(effectiveFactor(stepZoom(factor, 1), factor)),
            "-": () => setFactor(effectiveFactor(stepZoom(factor, -1), factor)),
            "0": () => setFactor(1),
          }
        : {}),
    };
    const run = action[event.key];
    if (run === undefined) return;
    event.preventDefault();
    run();
  };
  const meta = pages === 0 ? formatSize(size) : `Page ${page} of ${pages}`;
  return (
    <>
      <ViewerHeader kind="pdf" path={path} where={where} meta={meta}>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => goTo(page - 1)}
        >
          <ChevronUp aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => goTo(page + 1)}
        >
          <ChevronDown aria-hidden />
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="tabular-nums"
          aria-label={`Zoom ${percent(factor)}, show actual size`}
          onClick={() => setFactor(1)}
        >
          {percent(factor)}
        </Button>
      </ViewerHeader>
      <div
        ref={scroller}
        data-slot="viewer-pdf"
        data-viewer-keys=""
        role="document"
        aria-label={`${path}, page ${page} of ${pages}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto bg-canvas p-6 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {failed !== null ? (
          <p className="text-sm text-muted-foreground">This PDF could not be opened: {failed}</p>
        ) : doc === null ? (
          <p role="status" className="text-sm text-muted-foreground">
            Opening…
          </p>
        ) : (
          Array.from({ length: pages }, (_, index) => <Page key={index} doc={doc} number={index + 1} factor={factor} />)
        )}
      </div>
    </>
  );
}
