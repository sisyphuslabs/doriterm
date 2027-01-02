import type { ViewerZoom } from "@doriface/protocol/panels";
import { FindBar, IconButton, useCommittedRef } from "@doriface/ui";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { useViewerValue } from "./use-viewer-value.ts";
import { ViewerHeader } from "./viewer-header.tsx";
import { formatSize } from "./viewer-kind.ts";
import type { PageMatch } from "./pdf-match-rects.ts";
import { usePdfFind } from "./use-pdf-find.ts";
import type { ViewerControl } from "./viewer-control.ts";
import { PdfPage, type PageSize } from "./pdf-page.tsx";
import { clampPage } from "./pdf-paging.ts";
import { useBoxSize } from "./use-box-size.ts";
import { effectiveFactor, MIN_ZOOM, stepZoom } from "./viewer-zoom.ts";

const PDF_WORKER = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
const SCROLL_SETTLE_MS = 300;
const NO_MATCHES: readonly PageMatch[] = [];

export type OpenPdfDocument = (
  data: Uint8Array,
) => Promise<{ readonly promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> | void }>;

interface OpenedPdf {
  readonly doc: PDFDocumentProxy;
  readonly pageSize: PageSize | null;
}

const openBundledPdf: OpenPdfDocument = async (data) => {
  const [pdfjs, { BundledFonts, STANDARD_FONTS }] = await Promise.all([import("pdfjs-dist"), import("./pdf-fonts.ts")]);
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER;
  const task: PDFDocumentLoadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    standardFontDataUrl: STANDARD_FONTS,
    useWorkerFetch: false,
    BinaryDataFactory: BundledFonts,
  });
  return task;
};

function usePdfDocument(data: Uint8Array, openDocument: OpenPdfDocument) {
  const [opened, setOpened] = useState<OpenedPdf | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    let task: { readonly promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> | void } | undefined;
    setOpened(null);
    setFailed(null);
    const open = async () => {
      const loading = await openDocument(data);
      if (!current) {
        void loading.destroy();
        return;
      }
      task = loading;
      const doc = await loading.promise;
      if (!current) return;
      const first = doc.numPages > 0 ? await doc.getPage(1) : null;
      if (!current) return;
      const unit = first === null ? null : first.getViewport({ scale: 1 });
      const pageSize = unit === null ? null : { width: unit.width, height: unit.height };
      setOpened({ doc, pageSize });
    };
    open().catch((error: unknown) => {
      if (current) setFailed(error instanceof Error ? error.message : String(error));
    });
    return () => {
      current = false;
      void task?.destroy();
    };
  }, [data, openDocument]);
  return { doc: opened?.doc ?? null, failed, pageSize: opened?.pageSize ?? null };
}

function usePdfZoom(control: ViewerControl, fit: number) {
  const [stored = "fit", setPendingZoom] = useViewerValue(control.state?.zoom);
  const factor = effectiveFactor(stored, fit);
  const zoomTo = (zoom: ViewerZoom) => {
    setPendingZoom(zoom);
    control.onChange({ zoom });
  };
  return { factor, zoomTo };
}

/** A PDF read in place: white pages in both themes, "Page N of M" in the header, keys and controls to page (screen 5). */
export function PdfView({
  path,
  where,
  data,
  size,
  control,
  openDocument = openBundledPdf,
}: {
  readonly path: string;
  readonly where: string;
  readonly data: Uint8Array;
  readonly size: number;
  readonly control: ViewerControl;
  /** Custom PDF loader, used in tests to exercise document opening without module mocks. */
  readonly openDocument?: OpenPdfDocument;
}) {
  const { doc, failed, pageSize } = usePdfDocument(data, openDocument);
  const [page, setPage] = useState(control.state?.page ?? 1);
  const [scroller, box] = useBoxSize();
  const fit = pageSize === null || box.width === 0 ? 1 : Math.max(MIN_ZOOM, box.width / pageSize.width);
  const { factor, zoomTo } = usePdfZoom(control, fit);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPages = useRef<number[]>([]);
  const active = useCommittedRef(control);
  useEffect(() => {
    pendingPages.current = [];
  }, [data]);
  useEffect(
    () => () => {
      if (settle.current !== null) clearTimeout(settle.current);
    },
    [],
  );
  const pages = doc?.numPages ?? 0;
  const savePage = (target: number) => {
    const queue = pendingPages.current;
    const latest = queue.at(-1) ?? active.current.state?.page;
    if (target === latest) return;
    queue.push(target);
    active.current.onChange({ page: target });
  };
  const show = (target: number, preferMatch = false) => {
    // A page asked for wins over the page a scroll was about to save (its settle would page back there).
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = null;
    setPage(target);
    const sheet = scroller.current?.querySelector(`[data-page="${target}"]`);
    const match = preferMatch ? sheet?.querySelector('[data-slot="pdf-find-current"]') : null;
    if (match !== null && match !== undefined) match.scrollIntoView({ block: "center" });
    else sheet?.scrollIntoView({ block: "start" });
  };
  const goTo = (next: number, preferMatch = false) => {
    const target = clampPage(next, pages);
    show(target, preferMatch);
    savePage(target);
  };
  const followSavedPage = useEffectEvent((target: number, count: number) => {
    if (target !== page) show(clampPage(target, count));
  });
  const wanted = control.state?.page;
  useEffect(() => {
    if (wanted === undefined) return;
    const queue = pendingPages.current;
    // Ignore echoes of our own queued page writes so an earlier in-flight write cannot page back over a newer jump (#4084).
    const hit = queue.indexOf(wanted);
    if (hit !== -1) {
      queue.splice(0, hit + 1);
      return;
    }
    queue.length = 0;
    if (doc !== null) followSavedPage(wanted, doc.numPages);
  }, [doc, wanted]);
  // Opened at a saved page (a reload, a layout restored), the pages show it once: when the zoom is known and every sheet
  // up to it has its size. A scroll by the person before then wins, and nothing moves.
  const placing = useRef(true);
  const openedAt = useEffectEvent(() => page);
  useEffect(() => {
    const element = scroller.current;
    if (doc === null || pageSize === null || box.width === 0 || element === null || !placing.current) return;
    const target = clampPage(openedAt(), doc.numPages);
    const place = (): boolean => {
      const sheets = [...element.querySelectorAll<HTMLElement>("[data-page]")].slice(0, target);
      if (sheets.length < target || sheets.some((sheet) => sheet.style.height === "")) return false;
      placing.current = false;
      if (target > 1) sheets[target - 1]?.scrollIntoView({ block: "start" });
      return true;
    };
    if (place()) return;
    const watch = new MutationObserver(() => {
      if (!placing.current || place()) watch.disconnect();
    });
    watch.observe(element, { subtree: true, attributes: true, attributeFilter: ["style"] });
    return () => watch.disconnect();
  }, [doc, pageSize, box.width, scroller]);
  const onScroll = () => {
    placing.current = false;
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
      savePage(now);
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
  const find = usePdfFind(doc, (next) => goTo(next, true));
  // Navigation belongs to the viewer. Wait until the new match is drawn before scrolling to it.
  const revealFirst = useEffectEvent(() => {
    const first = find.matches[0];
    if (first !== undefined) goTo(first.page, true);
  });
  useEffect(() => {
    revealFirst();
  }, [find.matches]);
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
        data-selectable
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
              defaultSize={pageSize}
              scrollRoot={scroller}
            />
          ))
        )}
      </div>
    </>
  );
}
