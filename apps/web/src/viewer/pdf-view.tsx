import { FindBar, IconButton } from "@doriface/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { ViewerHeader } from "./viewer-header.tsx";
import { formatSize } from "./viewer-kind.ts";
import { findInPages } from "./pdf-find.ts";
import type { ViewerControl } from "./viewer-control.ts";
import { effectiveFactor, stepZoom } from "./viewer-zoom.ts";

const SCROLL_SETTLE_MS = 300;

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
  control,
}: {
  readonly path: string;
  readonly where: string;
  readonly data: Uint8Array;
  readonly size: number;
  readonly control: ViewerControl;
}) {
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [page, setPage] = useState(control.state?.page ?? 1);
  const factor = effectiveFactor(control.state?.zoom ?? "actual", 1);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (settle.current !== null) clearTimeout(settle.current);
  }, []);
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
  const show = (target: number) => {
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
    const box = scroller.current;
    if (box === null) return;
    const top = box.getBoundingClientRect().top;
    const shown = [...box.querySelectorAll<HTMLCanvasElement>("[data-page]")].findLast(
      (canvas) => canvas.getBoundingClientRect().top - top <= box.clientHeight / 2,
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
            f: () => setFinding(true),
            "=": () => control.onChange({ zoom: stepZoom(factor, 1) }),
            "-": () => control.onChange({ zoom: stepZoom(factor, -1) }),
            "0": () => control.onChange({ zoom: "actual" }),
          }
        : {}),
    };
    const run = action[event.key];
    if (run === undefined) return;
    event.preventDefault();
    run();
  };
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
  const meta = pages === 0 ? formatSize(size) : `Page ${page} of ${pages}`;
  return (
    <>
      <ViewerHeader kind="pdf" path={path} where={where} meta={meta}>
        <IconButton
          size="sm"
          label="Find in PDF"
          keys={["Mod", "F"]}
          icon={<Search aria-hidden />}
          pressed={finding}
          onClick={() => setFinding((open) => !open)}
        />
      </ViewerHeader>
      {finding ? (
        <FindBar
          query={query}
          onQueryChange={setQuery}
          inputRef={findInput}
          scope="PDF"
          result={
            query.trim() === "" ? null : { current: matches.length === 0 ? null : current + 1, total: matches.length }
          }
          onNext={() => step(1)}
          onPrevious={() => step(-1)}
          onClose={() => {
            setFinding(false);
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
          Array.from({ length: pages }, (_, index) => <Page key={index} doc={doc} number={index + 1} factor={factor} />)
        )}
      </div>
    </>
  );
}
