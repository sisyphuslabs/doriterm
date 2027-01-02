import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { ToastProvider } from "@doriface/ui";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { PdfPage } from "./pdf-page.tsx";
import { PdfView } from "./pdf-view.tsx";

let originalGetContext: typeof HTMLCanvasElement.prototype.getContext | undefined;
let drawImageWaiter: (() => void) | null = null;
let drawImageCount = 0;

function waitForDrawImage(afterCount = drawImageCount): Promise<void> {
  if (drawImageCount > afterCount) return Promise.resolve();
  return new Promise((resolve) => {
    drawImageWaiter = () => {
      if (drawImageCount > afterCount) {
        drawImageWaiter = null;
        resolve();
      }
    };
  });
}

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  Reflect.set(HTMLCanvasElement.prototype, "getContext", () => ({
    font: "",
    measureText: (text: string) => ({ width: text.length * 6 }),
    drawImage: () => {
      drawImageCount += 1;
      drawImageWaiter?.();
    },
  }));
});

afterAll(async () => {
  drawImageWaiter = null;
  if (originalGetContext !== undefined) {
    Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  }
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

interface FakeObserverControl {
  readonly options: IntersectionObserverInit[];
  readonly targets: Set<Element>;
  emit(target: Element, isIntersecting: boolean): void;
  restore(): void;
}

function installFakeIntersectionObserver(): FakeObserverControl {
  const original = globalThis.IntersectionObserver;
  const options: IntersectionObserverInit[] = [];
  const targets = new Set<Element>();
  const listeners = new Map<Element, IntersectionObserverCallback>();
  class FakeIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin: string;
    readonly scrollMargin: string = "0px";
    readonly thresholds: readonly number[];
    readonly #callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback, init?: IntersectionObserverInit) {
      this.#callback = callback;
      this.root = init?.root ?? null;
      this.rootMargin = init?.rootMargin ?? "0px";
      this.thresholds = Array.isArray(init?.threshold) ? init.threshold : [init?.threshold ?? 0];
      options.push(init ?? {});
    }
    observe(target: Element): void {
      targets.add(target);
      listeners.set(target, this.#callback);
    }
    unobserve(target: Element): void {
      targets.delete(target);
      listeners.delete(target);
    }
    disconnect(): void {
      for (const [target, cb] of listeners) {
        if (cb === this.#callback) {
          targets.delete(target);
          listeners.delete(target);
        }
      }
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  Reflect.set(globalThis, "IntersectionObserver", FakeIntersectionObserver);
  return {
    options,
    targets,
    emit(target, isIntersecting) {
      const cb = listeners.get(target);
      if (cb === undefined) return;
      const rect = target.getBoundingClientRect();
      const entry: IntersectionObserverEntry = {
        boundingClientRect: rect,
        intersectionRatio: isIntersecting ? 1 : 0,
        intersectionRect: rect,
        isIntersecting,
        rootBounds: null,
        target,
        time: 0,
      };
      cb([entry], new FakeIntersectionObserver(cb));
    },
    restore() {
      Reflect.set(globalThis, "IntersectionObserver", original);
    },
  };
}

interface FakePageHandles {
  readonly doc: PDFDocumentProxy;
  readonly getPageCalls: number[];
  readonly renderScales: number[];
  readonly offscreenCanvases: HTMLCanvasElement[];
  /** Settles with the first page that starts to draw. */
  readonly renderStarted: Promise<void>;
  readonly cancelCount: () => number;
  readonly textCancelCount: () => number;
  readonly cleanupCount: () => number;
  setNextRenderDeferred(): PromiseWithResolvers<void>;
  setNextTextDeferred(): void;
}

function createFakePdf(text = "Hello selectable PDF"): FakePageHandles {
  const getPageCalls: number[] = [];
  const renderScales: number[] = [];
  const offscreenCanvases: HTMLCanvasElement[] = [];
  const started = Promise.withResolvers<void>();
  let cancels = 0;
  let textCancels = 0;
  let cleanups = 0;
  let nextDeferred: PromiseWithResolvers<void> | null = null;
  let deferNextText = false;

  const page = {
    getViewport({ scale }: { readonly scale: number }) {
      return {
        width: 200 * scale,
        height: 300 * scale,
        scale,
        rotation: 0,
        offsetX: 0,
        offsetY: 0,
        transform: [scale, 0, 0, -scale, 0, 300 * scale],
        viewBox: [0, 0, 200, 300],
        rawDims: { pageWidth: 200, pageHeight: 300, pageX: 0, pageY: 0 },
      };
    },
    render({
      canvas,
      viewport,
    }: {
      readonly canvas: HTMLCanvasElement;
      readonly viewport: { readonly scale: number };
    }) {
      offscreenCanvases.push(canvas);
      started.resolve();
      renderScales.push(viewport.scale);
      const deferred = nextDeferred;
      nextDeferred = null;
      if (deferred === null) {
        return {
          promise: Promise.resolve(),
          cancel() {
            cancels += 1;
          },
        };
      }
      return {
        promise: deferred.promise,
        cancel() {
          cancels += 1;
          const err = new Error("Rendering cancelled");
          err.name = "RenderingCancelledException";
          deferred.reject(err);
        },
      };
    },
    streamTextContent() {
      const holdOpen = deferNextText;
      deferNextText = false;
      return new ReadableStream({
        start(controller) {
          if (holdOpen) return;
          controller.enqueue({
            items: [
              {
                str: text,
                dir: "ltr",
                width: 100,
                height: 12,
                transform: [12, 0, 0, 12, 10, 200],
                fontName: "g_d0_f1",
                hasEOL: true,
              },
            ],
            styles: {
              g_d0_f1: { fontFamily: "sans-serif", ascent: 0.8, descent: -0.2, vertical: false },
            },
            lang: null,
          });
          controller.close();
        },
        cancel() {
          textCancels += 1;
        },
      });
    },
    cleanup() {
      cleanups += 1;
      return true;
    },
  } as unknown as PDFPageProxy;

  const doc = {
    numPages: 10,
    async getPage(number: number) {
      getPageCalls.push(number);
      return page;
    },
  } as unknown as PDFDocumentProxy;

  return {
    doc,
    getPageCalls,
    renderScales,
    offscreenCanvases,
    renderStarted: started.promise,
    cancelCount: () => cancels,
    textCancelCount: () => textCancels,
    cleanupCount: () => cleanups,
    setNextRenderDeferred() {
      const deferred = Promise.withResolvers<void>();
      nextDeferred = deferred;
      return deferred;
    },
    setNextTextDeferred() {
      deferNextText = true;
    },
  };
}

test("PdfPage gates rasterization with IntersectionObserver, frees offscreen canvas, allows text selection, and evicts cleanly without losing placeholder size", async () => {
  const observer = installFakeIntersectionObserver();
  const fake = createFakePdf();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const scrollRoot = createRef<HTMLDivElement>();
  scrollRoot.current = container;
  try {
    await act(async () => {
      root.render(
        <PdfPage
          doc={fake.doc}
          number={3}
          factor={2}
          matches={[]}
          defaultSize={{ width: 200, height: 300 }}
          scrollRoot={scrollRoot}
        />,
      );
    });

    const sheet = container.querySelector<HTMLDivElement>('[data-page="3"]');
    const canvas = container.querySelector("canvas");
    const layer = container.querySelector<HTMLDivElement>(".pdf-text-layer");
    if (sheet === null || canvas === null || layer === null) throw new Error("PdfPage elements missing");

    // Observer configured with generous rootMargin and page stays unrasterized while off-screen.
    expect(observer.options[0]?.rootMargin).toBe("100% 0px");
    expect(observer.options[0]?.root).toBe(container);
    expect(fake.getPageCalls).toEqual([]);
    expect(sheet.style.width).toBe("400px");
    expect(sheet.style.height).toBe("600px");

    // Text layer must be selectable and accessible (no pointer-events-none or aria-hidden).
    expect(layer.className).not.toContain("pointer-events-none");
    expect(layer.hasAttribute("aria-hidden")).toBe(false);

    // Entering viewport triggers rasterization.
    const beforeFirstDraw = drawImageCount;
    await act(async () => {
      observer.emit(sheet, true);
    });
    await act(async () => {
      await waitForDrawImage(beforeFirstDraw);
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent ?? null).toBeNull();
    expect(fake.getPageCalls).toEqual([3]);
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(600);
    expect(fake.offscreenCanvases.length).toBe(1);
    // Offscreen canvas is zeroed right after copying onto the visible canvas.
    expect(fake.offscreenCanvases[0]?.width).toBe(0);
    expect(fake.offscreenCanvases[0]?.height).toBe(0);
    expect(layer.textContent).toContain("Hello selectable PDF");
    const range = document.createRange();
    range.selectNodeContents(layer);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    expect(getSelection()?.toString()).toContain("Hello selectable PDF");

    // Leaving viewport evicts the visible canvas and calls page.cleanup(), preserving placeholder box.
    await act(async () => {
      observer.emit(sheet, false);
    });

    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(fake.cleanupCount()).toBe(1);
    expect(layer.childNodes.length).toBe(0);
    expect(sheet.style.width).toBe("400px");
    expect(sheet.style.height).toBe("600px");

    // Returning to viewport re-renders cleanly.
    const beforeSecondDraw = drawImageCount;
    await act(async () => {
      observer.emit(sheet, true);
    });
    await act(async () => {
      await waitForDrawImage(beforeSecondDraw);
    });
    expect(fake.getPageCalls).toEqual([3, 3]);
    expect(canvas.width).toBe(400);
    expect(layer.textContent).toContain("Hello selectable PDF");
  } finally {
    await act(async () => root.unmount());
    observer.restore();
    container.remove();
  }
  // Unmounting an active page cleans up again.
  expect(fake.cleanupCount()).toBe(2);
});

test("PdfPage cancels in-flight render and text layer and zeroes offscreen canvas on eviction", async () => {
  const observer = installFakeIntersectionObserver();
  const fake = createFakePdf();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<PdfPage doc={fake.doc} number={2} factor={1} matches={[]} />);
    });
    const sheet = container.querySelector<HTMLDivElement>('[data-page="2"]');
    if (sheet === null) throw new Error("sheet missing");

    fake.setNextRenderDeferred();
    fake.setNextTextDeferred();
    await act(async () => {
      observer.emit(sheet, true);
    });
    await act(async () => {
      await fake.renderStarted;
    });
    expect(fake.offscreenCanvases.length).toBe(1);
    expect(fake.offscreenCanvases[0]?.width).toBe(200);

    await act(async () => {
      observer.emit(sheet, false);
    });
    expect(fake.cancelCount()).toBe(1);
    expect(fake.textCancelCount()).toBe(1);
    expect(fake.cleanupCount()).toBe(1);
    expect(fake.offscreenCanvases[0]?.width).toBe(0);
    expect(fake.offscreenCanvases[0]?.height).toBe(0);
  } finally {
    await act(async () => root.unmount());
    observer.restore();
    container.remove();
  }
});

test("PdfPage renders immediately when IntersectionObserver is unavailable and when holding the active Find match", async () => {
  const original = globalThis.IntersectionObserver;
  const fakeFallback = createFakePdf("Fallback page");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    Reflect.set(globalThis, "IntersectionObserver", undefined);
    const beforeFallback = drawImageCount;
    await act(async () => {
      root.render(<PdfPage doc={fakeFallback.doc} number={1} factor={1} matches={[]} />);
    });
    await act(async () => {
      await waitForDrawImage(beforeFallback);
    });
    expect(fakeFallback.getPageCalls).toEqual([1]);
    expect(container.querySelector(".pdf-text-layer")?.textContent).toContain("Fallback page");
  } finally {
    await act(async () => root.unmount());
    Reflect.set(globalThis, "IntersectionObserver", original);
  }

  // With IntersectionObserver present and page off-screen, a current Find match forces it to render and scroll.
  const observer = installFakeIntersectionObserver();
  const fakeFind = createFakePdf("Target match text");
  const scrolled: ScrollIntoViewOptions[] = [];
  const originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
    if (typeof arg === "object" && arg !== null) scrolled.push(arg);
  };
  const root2 = createRoot(container);
  try {
    const beforeFindDraw = drawImageCount;
    await act(async () => {
      root2.render(
        <PdfPage
          doc={fakeFind.doc}
          number={7}
          factor={1}
          matches={[{ index: 0, length: 6, current: true }]}
          defaultSize={{ width: 200, height: 300 }}
        />,
      );
    });
    await act(async () => {
      await waitForDrawImage(beforeFindDraw);
    });
    expect(fakeFind.getPageCalls).toEqual([7]);
    expect(container.querySelector('[data-slot="pdf-find-current"]')).not.toBeNull();
    expect(scrolled).toContainEqual({ block: "center" });
  } finally {
    Element.prototype.scrollIntoView = originalScroll;
    await act(async () => root2.unmount());
    observer.restore();
    container.remove();
  }
});

test("PdfPage keeps the visible canvas drawn while redrawing off-screen on zoom change", async () => {
  const observer = installFakeIntersectionObserver();
  const fake = createFakePdf("Zoomable");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<PdfPage doc={fake.doc} number={1} factor={1} matches={[]} />);
    });
    const sheet = container.querySelector<HTMLDivElement>('[data-page="1"]');
    const canvas = container.querySelector("canvas");
    if (sheet === null || canvas === null) throw new Error("elements missing");

    const beforeInitial = drawImageCount;
    await act(async () => {
      observer.emit(sheet, true);
    });
    await act(async () => {
      await waitForDrawImage(beforeInitial);
    });
    expect(canvas.width).toBe(200);

    const pending = fake.setNextRenderDeferred();
    const beforeZoom = drawImageCount;
    await act(async () => {
      root.render(<PdfPage doc={fake.doc} number={1} factor={2} matches={[]} />);
    });
    // While the zoom redraw is still in flight, the visible canvas stays painted and page.cleanup() is not called.
    expect(canvas.width).toBe(200);
    expect(fake.cleanupCount()).toBe(0);

    await act(async () => {
      pending.resolve();
      await waitForDrawImage(beforeZoom);
    });
    expect(canvas.width).toBe(400);
  } finally {
    await act(async () => root.unmount());
    observer.restore();
    container.remove();
  }
});

test("PdfView commits doc and pageSize together so pages mount sized at fit zoom with no double rasterization", async () => {
  const observer = installFakeIntersectionObserver();
  const originalResize = globalThis.ResizeObserver;
  const resizeCallbacks = new Set<() => void>();
  class FakeResizeObserver extends originalResize {
    constructor(onResize: ResizeObserverCallback) {
      super(onResize);
      const fire = () => {
        onResize(
          [
            {
              target: container,
              contentRect: new DOMRect(0, 0, 400, 600),
              borderBoxSize: [],
              contentBoxSize: [],
              devicePixelContentBoxSize: [],
            },
          ],
          this,
        );
      };
      this.observe = () => {
        resizeCallbacks.add(fire);
      };
      this.disconnect = () => {
        resizeCallbacks.delete(fire);
      };
    }
  }
  globalThis.ResizeObserver = FakeResizeObserver;

  const scrolledTargets: { readonly page: string | null; readonly width: string; readonly height: string }[] = [];
  const originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () {
    const el = this instanceof HTMLElement ? this : null;
    scrolledTargets.push({
      page: el?.getAttribute("data-page") ?? null,
      width: el?.style.width ?? "",
      height: el?.style.height ?? "",
    });
  };

  const fake = createFakePdf("Sized on initial commit");
  const firstPageGate = Promise.withResolvers<PDFPageProxy>();
  const originalGetPage = fake.doc.getPage.bind(fake.doc);
  let firstCall = true;
  fake.doc.getPage = async (number: number) => {
    const page = await originalGetPage(number);
    if (number === 1 && firstCall) {
      firstCall = false;
      return firstPageGate.promise;
    }
    return page;
  };
  const openDocument = async () => ({
    promise: Promise.resolve(fake.doc),
    destroy: () => undefined,
  });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const data = new Uint8Array([1, 2, 3]);
  try {
    await act(async () => {
      root.render(
        <ToastProvider>
          <PdfView
            path="/docs/spec.pdf"
            where="local:/docs/spec.pdf"
            data={data}
            size={1024}
            control={{ state: { path: "/docs/spec.pdf" }, onChange: () => undefined }}
            openDocument={openDocument}
          />
        </ToastProvider>,
      );
    });
    // Establish container width = 400px so fit zoom = 400 / 200 = 2, and request saved page 5 before doc commits.
    await act(async () => {
      for (const fire of resizeCallbacks) fire();
      root.render(
        <ToastProvider>
          <PdfView
            path="/docs/spec.pdf"
            where="local:/docs/spec.pdf"
            data={data}
            size={1024}
            control={{ state: { path: "/docs/spec.pdf", page: 5 }, onChange: () => undefined }}
            openDocument={openDocument}
          />
        </ToastProvider>,
      );
    });

    // While page 1's unit viewport is still loading, no PdfPage mounts prematurely with defaultSize === null.
    expect(container.querySelectorAll("[data-page]")).toHaveLength(0);

    // Resolve page 1 measurement: doc and pageSize commit atomically together.
    const measuredPage = await originalGetPage(1);
    await act(async () => {
      firstPageGate.resolve(measuredPage);
    });

    const pages = [...container.querySelectorAll<HTMLDivElement>("[data-page]")];
    expect(pages).toHaveLength(10);
    // Every page placeholder already holds fit-zoomed dimensions (200*2 x 300*2) on the very first commit.
    for (const sheet of pages) {
      expect(sheet.style.width).toBe("400px");
      expect(sheet.style.height).toBe("600px");
    }
    // Saved page jump scrolled page 5 after its placeholder was already sized.
    expect(scrolledTargets).toContainEqual({ page: "5", width: "400px", height: "600px" });
    // Off-screen pages have not started rasterizing.
    expect(fake.renderScales).toEqual([]);

    // When page 1 enters the viewport, it rasterizes once directly at fit scale (2), never at scale 1 first.
    const page1 = pages[0];
    if (page1 === undefined) throw new Error("page 1 missing");
    const beforeDraw = drawImageCount;
    await act(async () => {
      observer.emit(page1, true);
    });
    await act(async () => {
      await waitForDrawImage(beforeDraw);
    });
    expect(fake.renderScales).toEqual([2]);
    expect(fake.cancelCount()).toBe(0);
  } finally {
    Element.prototype.scrollIntoView = originalScroll;
    globalThis.ResizeObserver = originalResize;
    await act(async () => root.unmount());
    observer.restore();
    container.remove();
  }
});
