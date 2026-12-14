import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom Renderer: direct GPU redraws that bypass _gpuFrame (focus/class mutation in
 * _observeHost, cursor blink timer in _syncBlink, and setSelectedCells) must rebuild rows when another terminal has
 * cleared the shared GlyphAtlas (gpu.atlasStale === true), or fall back to DOM if the screen overflows the fresh atlas
 * (Part of #3600).
 */
const { Renderer } = (await import(join(dist, "renderer.js"))) as {
  Renderer: new (
    container: object,
    options?: { renderer?: string; colorHost?: object },
  ) => {
    cols: number;
    rows: number;
    gpu: FakeGpu | null;
    gpuCore: object | null;
    gpuShown: boolean;
    gpuAllDirty: boolean;
    gpuCoreCursor: { row: number; col: number; shape: string; visible: boolean; blinking: boolean } | null;
    staleRows: Set<number>;
    rowEls: object[];
    setSelectedCells(cells: readonly { readonly row: object; readonly from: number; readonly to: number }[]): void;
  };
};

interface FakeGpu {
  atlasStale: boolean;
  readonly canvas: { hidden: boolean; style: Record<string, string> };
  readonly calls: string[];
  acknowledgeAtlas(): void;
  updateRow(core: object, row: number): void;
  setSelection(runs: readonly unknown[]): void;
  setCursor(cursor: unknown): void;
  draw(): void;
}

const savedGlobals = {
  document: (globalThis as Record<string, unknown>)["document"],
  MutationObserver: (globalThis as Record<string, unknown>)["MutationObserver"],
};

afterEach(() => {
  for (const [k, v] of Object.entries(savedGlobals)) {
    if (v === undefined) Reflect.deleteProperty(globalThis, k);
    else (globalThis as Record<string, unknown>)[k] = v;
  }
});

/** What a MutationObserver hands its callback: the records of one batch, each with the old value it was asked for. */
type Records = readonly { readonly oldValue: string | null }[];

function makeHarness(options: { readonly overflowOnRebuild?: boolean } = {}) {
  const observerCallbacks: ((records: Records) => void)[] = [];
  (globalThis as Record<string, unknown>)["MutationObserver"] = class {
    constructor(cb: (records: Records) => void) {
      observerCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>)["document"] = {
    createElement: makeEl,
  };

  const host = { ...makeEl(), getAttribute: (name: string) => (name === "class" ? "wterm focused" : null) };
  const container = { ...makeEl(), parentElement: host };
  const renderer = new Renderer(container, { renderer: "webgl", colorHost: host });
  const row0 = makeEl();
  const row1 = makeEl();
  const row2 = makeEl();
  renderer.cols = 10;
  renderer.rows = 3;
  renderer.rowEls = [row0, row1, row2];
  renderer.gpuShown = true;
  renderer.gpuAllDirty = false;
  renderer.gpuCoreCursor = { row: 0, col: 0, shape: "block", visible: true, blinking: false };
  renderer.gpuCore = { kind: "fake-core" };

  const gpu: FakeGpu = {
    atlasStale: false,
    canvas: { hidden: false, style: {} },
    calls: [],
    acknowledgeAtlas() {
      this.calls.push("ack");
      this.atlasStale = false;
    },
    updateRow(_c: object, r: number) {
      this.calls.push(`update:${String(r)}`);
      if (options.overflowOnRebuild && r === 1) this.atlasStale = true;
    },
    setSelection() {
      this.calls.push("setSelection");
    },
    setCursor() {
      this.calls.push("setCursor");
    },
    draw() {
      this.calls.push("draw");
    },
  };
  renderer.gpu = gpu;
  const invoke = (name: string) => (Reflect.get(renderer, name) as () => void).call(renderer);
  // A focus change: the host's class list ends the batch with a class it did not have.
  const fireHostMutation = () => observerCallbacks.forEach((cb) => cb([{ oldValue: "wterm" }]));
  return { renderer, gpu, row0, invoke, fireHostMutation };
}

test("focus mutation (_observeHost) rebuilds every row before draw when shared GlyphAtlas cleared (#3600)", () => {
  const { renderer, gpu, invoke, fireHostMutation } = makeHarness();
  invoke("_observeHost");
  gpu.atlasStale = true;
  fireHostMutation();
  expect(gpu.calls).toEqual(["setCursor", "ack", "update:0", "update:1", "update:2", "draw"]);
  expect(renderer.gpuShown).toBe(true);
});

test("setSelectedCells rebuilds every row before draw when shared GlyphAtlas cleared, and skips rebuild when fresh (#3600)", () => {
  const { renderer, gpu, row0 } = makeHarness();
  renderer.setSelectedCells([{ row: row0, from: 0, to: 3 }]);
  expect(gpu.calls).toEqual(["setSelection", "draw"]);

  gpu.calls.length = 0;
  gpu.atlasStale = true;
  renderer.setSelectedCells([{ row: row0, from: 1, to: 4 }]);
  expect(gpu.calls).toEqual(["setSelection", "ack", "update:0", "update:1", "update:2", "draw"]);
});

test("direct GPU redraw falls back to DOM (_hideGpu) if rebuilding still overflows the fresh GlyphAtlas (#3600)", () => {
  const { renderer, gpu, row0 } = makeHarness({ overflowOnRebuild: true });
  gpu.atlasStale = true;
  renderer.setSelectedCells([{ row: row0, from: 0, to: 2 }]);
  expect(gpu.calls).toEqual(["setSelection", "ack", "update:0", "update:1", "update:2", "ack"]);
  expect(renderer.gpuShown).toBe(false);
  expect(gpu.canvas.hidden).toBe(true);
  expect(renderer.gpuAllDirty).toBe(true);
});

test("_drawGpu DOM fallback keeps all live rows dirty and renders DOM immediately when viewport is cached (#3600)", () => {
  const { renderer, gpu, row0 } = makeHarness({ overflowOnRebuild: true });
  let domRenderCalls = 0;
  let staleAtRender: number[] = [];
  const origRender = (renderer as unknown as { render: (c: object, v: object) => void }).render;
  (renderer as unknown as { render: (c: object, v: object) => void }).render = function () {
    domRenderCalls += 1;
    staleAtRender = [...renderer.staleRows].toSorted((a, b) => a - b);
  };
  (renderer as unknown as { gpuViewport: object | null }).gpuViewport = {
    live: true,
    rowHeight: 16,
    charWidth: 7,
    scrollTop: 0,
    clientHeight: 48,
  };
  gpu.atlasStale = true;
  renderer.setSelectedCells([{ row: row0, from: 0, to: 2 }]);
  (renderer as unknown as { render: (c: object, v: object) => void }).render = origRender;

  expect(renderer.gpuShown).toBe(false);
  expect(domRenderCalls).toBe(1);
  expect(staleAtRender).toEqual([0, 1, 2]);
});

test("GpuGrid.draw() flushes tiles via microtask instead of a document.body ResizeObserver probe (#3600)", async () => {
  const { GpuGrid } = (await import(join(dist, "gpu-renderer.js"))) as { GpuGrid: { create(): unknown } };
  let resizeObserversCreated = 0;
  const drawImageCalls: unknown[][] = [];
  const restore = swapGlobals({
    window: { devicePixelRatio: 2 },
    ResizeObserver: class {
      constructor() {
        resizeObserversCreated += 1;
      }
      observe() {}
      disconnect() {}
    },
    document: {
      createElement: (tag: string) => {
        const el = makeEl() as Record<string, unknown>;
        if (tag === "canvas") {
          el["width"] = 0;
          el["height"] = 0;
          el["getContext"] = () => ({
            drawImage: (...args: unknown[]) => drawImageCalls.push(args),
          });
        }
        return el;
      },
      body: { appendChild() {} },
      fonts: { status: "loaded" },
    },
    OffscreenCanvas: fakeOffscreenCanvas([]),
  });

  try {
    const grid = GpuGrid.create() as {
      configure(c: number, r: number, m: object, p: object): boolean;
      draw(): void;
      destroy(): void;
    } | null;
    if (!grid) throw new Error("expected GpuGrid");
    grid.configure(
      4,
      2,
      { charWidth: 7, rowHeight: 16, fontFamily: "monospace", fontSize: 13, lineHeight: "16px" },
      {
        fg: 0xffffff,
        bg: 0x000000,
        cursor: 0xffffff,
        selectionBg: 0xffffff,
        selectionFg: 0x000000,
        ansi: Array.from({ length: 16 }, () => 0),
      },
    );
    grid.draw();
    await Promise.resolve();
    await Promise.resolve();
    expect(resizeObserversCreated).toBe(0);
    expect(drawImageCalls.length).toBe(1);
    grid.destroy();
  } finally {
    restore();
  }
});
