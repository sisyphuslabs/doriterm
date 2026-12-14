import type { ViewerZoom } from "@doriface/protocol/panels";
import { FindBar, IconButton } from "@doriface/ui";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { ViewerHeader } from "./viewer-header.tsx";
import { formatSize } from "./viewer-kind.ts";
import type { PageMatch } from "./pdf-match-rects.ts";
import { usePdfFind } from "./use-pdf-find.ts";
import type { ViewerControl } from "./viewer-control.ts";
import { PdfPage } from "./pdf-page.tsx";
import { clampPage } from "./pdf-paging.ts";
import { useBoxSize } from "./use-box-size.ts";
import { effectiveFactor, MIN_ZOOM, stepZoom } from "./viewer-zoom.ts";

const SCROLL_SETTLE_MS = 300;
const NO_MATCHES: readonly PageMatch[] = [];

/** A PDF read in place: white pages in both themes, "Page N of M" in the header, keys and controls to page (screen 5). */
export function PdfView({
  path,
  where,
  data,
  size,
  control,
}: {
  readonly path: string;
  readonly where: string;
  readonly data: Uint8Array;
  readonly size: number;
  readonly control: ViewerControl;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [page, setPage] = useState(control.state?.page ?? 1);
  const [scroller, box] = useBoxSize();
  const [pageWidth, setPageWidth] = useState<number | null>(null);
  const fit = pageWidth === null || box.width === 0 ? 1 : Math.max(MIN_ZOOM, box.width / pageWidth);
  const [pendingZoom, setPendingZoom] = useState<ViewerZoom | null>(null);
  const savedZoom = control.state?.zoom;
  useEffect(() => {
    if (pendingZoom !== null && savedZoom === pendingZoom) setPendingZoom(null);
  }, [savedZoom, pendingZoom]);
  const factor = effectiveFactor(pendingZoom ?? savedZoom ?? "fit", fit);
  const zoomTo = (zoom: ViewerZoom) => {
    setPendingZoom(zoom);
    control.onChange({ zoom });
  };
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (settle.current !== null) clearTimeout(settle.current);
    },
    [],
  );
  useEffect(() => {
    let current = true;
    let task: PDFDocumentLoadingTask | undefined;
    const open = async () => {
      const [pdfjs, { BundledFonts, STANDARD_FONTS }] = await Promise.all([
        import("pdfjs-dist"),
        import("./pdf-fonts.ts"),
      ]);
      if (!current) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
      task = pdfjs.getDocument({
        data: new Uint8Array(data),
        standardFontDataUrl: STANDARD_FONTS,
        useWorkerFetch: false,
        BinaryDataFactory: BundledFonts,
      });
      const opened = await task.promise;
      if (!current) return;
      setDoc(opened);
      const first = await opened.getPage(1);
      if (current) setPageWidth(first.getViewport({ scale: 1 }).width);
    };
    open().catch((error: unknown) => {
      if (current) setFailed(error instanceof Error ? error.message : String(error));
    });
    return () => {
      current = false;
      void task?.destroy();
    };
  }, [data]);
  const pages = doc?.numPages ?? 0;
  const show = (target: number) => {
    // A page asked for wins over the page a scroll was about to save (its settle would page back there).
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = null;
    setPage(target);
    scroller.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" });
  };
  const goTo = (next: number) => {
    const target = clampPage(next, pages);
    show(target);
    if (target !== control.state?.page) control.onChange({ page: target });
  };
  const wanted = control.state?.page;
  useEffect(() => {
    if (doc !== null && wanted !== undefined && wanted !== page) show(clampPage(wanted, doc.numPages));
  }, [doc, wanted]);
  const onScroll = () => {
    const element = scroller.current;
    if (element === null) return;
    const top = element.getBoundingClientRect().top;
    const shown = [...element.querySelectorAll<HTMLElement>("[data-page]")].findLast(
      (sheet) => sheet.getBoundingClientRect().top - top <= element.clientHeight / 2,
    );
    if (shown === undefined) return;
    const now = Number(shown.dataset["page"]);
    setPage(now);
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      if (now !== control.state?.page) control.onChange({ page: now });
    }, SCROLL_SETTLE_MS);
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
            f: () => find.setFinding(true),
            "=": () => zoomTo(stepZoom(factor, 1)),
            "-": () => zoomTo(stepZoom(factor, -1)),
            "0": () => zoomTo("actual"),
          }
        : {}),
    };
    const run = action[event.key];
    if (run === undefined) return;
    event.preventDefault();
    run();
  };
  const find = usePdfFind(doc, goTo);
  const meta = pages === 0 ? formatSize(size) : `Page ${page} of ${pages}`;
  return (
    <>
      <ViewerHeader kind="pdf" path={path} where={where} meta={meta}>
        <IconButton
          size="sm"
          label="Find in PDF"
          keys={["Mod", "F"]}
          icon={<Search aria-hidden />}
          pressed={find.finding}
          onClick={() => find.setFinding((open) => !open)}
        />
      </ViewerHeader>
      {find.finding ? (
        <FindBar
          query={find.query}
          onQueryChange={find.setQuery}
          inputRef={find.input}
          scope="PDF"
          result={
            find.query.trim() === ""
              ? null
              : { current: find.matches.length === 0 ? null : find.current, total: find.matches.length }
          }
          onNext={() => find.step(1)}
          onPrevious={() => find.step(-1)}
          onClose={() => {
            find.setFinding(false);
            scroller.current?.focus();
          }}
          className="border-b border-border"
        />
      ) : null}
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
          Array.from({ length: pages }, (_, index) => (
            <PdfPage
              key={index}
              doc={doc}
              number={index + 1}
              factor={factor}
              matches={find.byPage.get(index + 1) ?? NO_MATCHES}
            />
          ))
        )}
      </div>
    </>
  );
}
