import { afterEach, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { type FakeGl, fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * A lost WebGL context (display sleep, a GPU switch, the GPU process restarting) takes every texture with it, the
 * shared glyph atlas included, while the slot ids the rows were built with stay behind. The installed (patched)
 * @wterm/dom must show DOM text while the context is lost and come back to WebGL on a fresh context, with fresh atlases,
 * once the browser restores it (#3619).
 */

interface Grid {
  readonly contextLost: boolean;
  configure(cols: number, rows: number, metrics: object, palette: object): boolean;
  destroy(): void;
}
interface GridClass {
  readonly recovering: boolean;
  create(): Grid | null;
}

const METRICS = { charWidth: 7, rowHeight: 16, fontFamily: "monospace", fontSize: 13, lineHeight: "16px" };
const PALETTE = {
  fg: 0xffffff,
  bg: 0,
  cursor: 0xffffff,
  selectionBg: 0xffffff,
  selectionFg: 0,
  ansi: Array.from({ length: 16 }, () => 0),
};

let restoreGlobals = () => {};
afterEach(() => restoreGlobals());

/** A module instance of its own, so this file's shared context starts empty whatever ran before it. */
async function freshGpu(tag: string) {
  const made: { gl: FakeGl; fire(type: string): void }[] = [];
  restoreGlobals = swapGlobals({
    window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ ...makeEl(), getContext: () => ({ drawImage() {} }) }) },
    OffscreenCanvas: fakeOffscreenCanvas(made),
  });
  const { GpuGrid } = (await import(`${join(wtermDist, "gpu-renderer.js")}?${tag}`)) as { GpuGrid: GridClass };
  return { GpuGrid, made };
}

function loseAndRestore(context: { gl: FakeGl; fire(type: string): void }, restored: boolean) {
  context.gl.lost = true;
  context.fire("webglcontextlost");
  if (!restored) return;
  context.gl.lost = false;
  context.fire("webglcontextrestored");
}

test("a lost context keeps terminals on DOM text until restored, then a new grid draws on a fresh context and atlas", async () => {
  const { GpuGrid, made } = await freshGpu("restore");
  const before = GpuGrid.create();
  if (!before) throw new Error("expected a grid on the first context");
  before.configure(4, 2, METRICS, PALETTE);
  const [first] = made;
  if (!first) throw new Error("expected the shared context");

  loseAndRestore(first, false);
  expect(before.contextLost).toBe(true);
  expect(GpuGrid.create()).toBeNull();
  expect(GpuGrid.recovering).toBe(true);

  first.fire("webglcontextrestored");
  first.gl.lost = false;
  expect(GpuGrid.recovering).toBe(false);
  const after = GpuGrid.create();
  if (!after) throw new Error("expected WebGL back once the context is restored");
  expect(made).toHaveLength(2);
  expect(after.contextLost).toBe(false);
  // A new grid rebuilds every row, against an atlas whose texture lives on the new context.
  expect(after.configure(4, 2, METRICS, PALETTE)).toBe(true);
  expect(made[1]?.gl.textures).toHaveLength(1);
  // The old context's grid stays lost: its renderer drops it rather than drawing slots from the old atlas.
  expect(before.contextLost).toBe(true);
});

test("a context that keeps getting lost leaves the page on DOM text for good", async () => {
  const { GpuGrid, made } = await freshGpu("budget");
  for (let loss = 0; loss < 3; loss++) {
    expect(GpuGrid.create()).not.toBeNull();
    const context = made.at(-1);
    if (!context) throw new Error("expected a context");
    loseAndRestore(context, true);
  }
  expect(GpuGrid.create()).not.toBeNull();
  const last = made.at(-1);
  if (!last) throw new Error("expected a context");
  loseAndRestore(last, true);
  expect(GpuGrid.create()).toBeNull();
  expect(GpuGrid.recovering).toBe(false);
});

const { Renderer, BITMAP_RELEASE_MS } = (await import(join(wtermDist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
  BITMAP_RELEASE_MS: number;
};
const { GpuGrid: SharedGpuGrid } = (await import(join(wtermDist, "gpu-renderer.js"))) as { GpuGrid: GridClass };

function makeRenderer() {
  const observers: (() => void)[] = [];
  restoreGlobals = swapGlobals({
    document: { createElement: makeEl },
    MutationObserver: class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  });
  const host = makeEl();
  const renderer = new Renderer({ ...makeEl(), parentElement: host }, { renderer: "webgl", colorHost: host });
  renderer["cols"] = 10;
  renderer["rows"] = 3;
  return { renderer, observers };
}

test("a context lost while the terminal sits idle shows DOM text at its next blink or focus redraw", () => {
  const { renderer } = makeRenderer();
  const calls: string[] = [];
  const canvas = { hidden: false, style: {} };
  renderer["gpu"] = {
    contextLost: true,
    atlasStale: false,
    canvas,
    draw: () => calls.push("draw"),
    destroy: () => calls.push("destroy"),
  };
  renderer["gpuShown"] = true;
  const core = { kind: "core" };
  const viewport = { live: true, rowHeight: 16, charWidth: 7, scrollTop: 0, clientHeight: 48 };
  renderer["gpuCore"] = core;
  renderer["gpuViewport"] = viewport;
  const rendered: unknown[][] = [];
  renderer["render"] = (...args: unknown[]) => {
    rendered.push(args);
    expect(renderer["_skipGpuOnce"]).toBe(true);
  };

  (renderer["_drawGpu"] as () => void).call(renderer);

  expect(calls).toEqual(["destroy"]);
  expect(canvas.hidden).toBe(true);
  expect(renderer["gpu"]).toBeNull();
  expect(renderer["gpuShown"]).toBe(false);
  expect(renderer["gpuAllDirty"]).toBe(true);
  expect([...(renderer["staleRows"] as Set<number>)].toSorted()).toEqual([0, 1, 2]);
  expect(rendered).toEqual([[core, viewport]]);
});

/** A renderer whose container is laid out only once `show()` is called, with the resize observers it made. */
function makeHiddenRenderer() {
  const resized: ((entries: { target: object }[]) => void)[] = [];
  restoreGlobals = swapGlobals({
    document: { createElement: makeEl },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      constructor(callback: (entries: { target: object }[]) => void) {
        resized.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  let laidOut = false;
  const host = makeEl();
  const container = { ...makeEl(), parentElement: host, getClientRects: () => (laidOut ? [{}] : []) };
  const renderer = new Renderer(container, { renderer: "webgl", colorHost: host });
  renderer["cols"] = 10;
  renderer["rows"] = 3;
  const show = () => {
    laidOut = true;
    for (const callback of resized) callback([{ target: container }]);
  };
  return { renderer, show };
}

test("a context lost while the terminal is hidden with its canvas freed shows DOM text in the frame that shows it again", () => {
  const { renderer, show } = makeHiddenRenderer();
  const calls: string[] = [];
  const canvas = { hidden: false, style: {} };
  const gpu = {
    contextLost: false,
    atlasStale: false,
    canvas,
    release: () => calls.push("release"),
    draw: () => calls.push("draw"),
    drawNow: () => calls.push("drawNow"),
    destroy: () => calls.push("destroy"),
  };
  renderer["gpu"] = gpu;
  renderer["gpuShown"] = true;
  const core = { kind: "core" };
  const viewport = { live: true, rowHeight: 16, charWidth: 7, scrollTop: 0, clientHeight: 48 };
  renderer["gpuCore"] = core;
  renderer["gpuViewport"] = viewport;
  const rendered: unknown[][] = [];
  renderer["render"] = (...args: unknown[]) => {
    rendered.push(args);
    expect(renderer["_skipGpuOnce"]).toBe(true);
  };

  jest.useFakeTimers();
  try {
    (renderer["releaseBitmaps"] as () => void).call(renderer);
    jest.advanceTimersByTime(BITMAP_RELEASE_MS);
  } finally {
    jest.useRealTimers();
  }
  expect(calls).toEqual(["release"]);
  gpu.contextLost = true;
  show();

  expect(calls).toEqual(["release", "destroy"]);
  expect(canvas.hidden).toBe(true);
  expect(renderer["gpu"]).toBeNull();
  expect(renderer["gpuShown"]).toBe(false);
  expect([...(renderer["staleRows"] as Set<number>)].toSorted()).toEqual([0, 1, 2]);
  expect(rendered).toEqual([[core, viewport]]);
});

test("a grid made again after a lost context clips no rows until its own canvas is placed over them", () => {
  const { renderer } = makeRenderer();
  const container = renderer["container"] as ReturnType<typeof makeEl>;
  renderer["gpu"] = { contextLost: true, atlasStale: false, canvas: { hidden: false, style: {} }, destroy() {} };
  renderer["gpuShown"] = true;
  // The lost grid's canvas sat over the rows.
  renderer["gpuPlaced"] = true;
  renderer["render"] = () => {};
  (renderer["_drawGpu"] as () => void).call(renderer);
  expect(renderer["gpu"]).toBeNull();

  // The grid made on the restored context holds a frame, but no frame has laid its rows out to place its new canvas
  // (a terminal rendered while it is not laid out): its canvas sits at the top of the history, not over the rows.
  renderer["gpu"] = { framed: true, canvas: { hidden: false, style: {} } };
  renderer["gpuShown"] = true;
  (renderer["_syncGpuFramed"] as () => void).call(renderer);
  expect(container.classList.contains("term-gpu-framed")).toBe(false);
});

test("while the context waits to be restored the terminal keeps wanting WebGL; with no WebGL at all it stops asking", () => {
  const { renderer } = makeRenderer();
  const create = SharedGpuGrid.create;
  const recovering = Object.getOwnPropertyDescriptor(SharedGpuGrid, "recovering");
  let waiting = true;
  Object.defineProperty(SharedGpuGrid, "recovering", { configurable: true, get: () => waiting });
  (SharedGpuGrid as { create(): Grid | null }).create = () => null;
  try {
    const frame = renderer["_gpuFrame"] as (core: object, viewport: object, resized: boolean) => boolean;
    expect(frame.call(renderer, {}, {}, false)).toBe(false);
    expect(renderer["gpuWanted"]).toBe(true);
    waiting = false;
    expect(frame.call(renderer, {}, {}, false)).toBe(false);
    expect(renderer["gpuWanted"]).toBe(false);
  } finally {
    (SharedGpuGrid as { create(): Grid | null }).create = create;
    if (recovering) Object.defineProperty(SharedGpuGrid, "recovering", recovering);
  }
});
