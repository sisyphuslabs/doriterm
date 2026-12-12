import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * A terminal out of layout (a hidden tab, a pane a zoom hides) frees its canvases' bitmaps only once it has stayed out
 * of layout for BITMAP_RELEASE_MS; laid out again before then, it keeps them, so switching between tabs reallocates
 * nothing. Driven on the installed (patched) @wterm/dom with fake timers and resize observers the test runs itself.
 */

const { Renderer, BITMAP_RELEASE_MS } = (await import(join(wtermDist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
  BITMAP_RELEASE_MS: number;
};

const { GpuGrid } = (await import(join(wtermDist, "gpu-renderer.js"))) as {
  GpuGrid: { create(): Record<string, unknown> | null };
};

let restoreGlobals = () => {};
let made: Record<string, unknown>[] = [];
beforeEach(() => jest.useFakeTimers());
// Destroyed, a renderer leaves the resize observer its bitmaps share with every other renderer of the page.
afterEach(() => {
  for (const renderer of made) (renderer["destroy"] as () => void).call(renderer);
  made = [];
  restoreGlobals();
  jest.useRealTimers();
});

interface Observer {
  readonly callback: (entries: { target: object }[]) => void;
  readonly targets: Set<object>;
}

function makeTerminals(count: number, globals: Readonly<Record<string, unknown>> = {}) {
  const observers: Observer[] = [];
  restoreGlobals = swapGlobals({
    document: { createElement: makeEl },
    ...globals,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      readonly targets = new Set<object>();
      readonly callback: (entries: { target: object }[]) => void;
      constructor(callback: (entries: { target: object }[]) => void) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target: object) {
        this.targets.add(target);
      }
      unobserve(target: object) {
        this.targets.delete(target);
      }
      disconnect() {
        this.targets.clear();
      }
    },
  });
  const terminals = Array.from({ length: count }, () => {
    const host = { ...makeEl(), style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} } };
    const state = { laidOut: true };
    const container = { ...makeEl(), parentElement: host, getClientRects: () => (state.laidOut ? [{}] : []) };
    const renderer = new Renderer(container, { renderer: "webgl", colorHost: host });
    made.push(renderer);
    renderer["cols"] = 10;
    renderer["rows"] = 3;
    const calls: string[] = [];
    renderer["gpu"] = {
      contextLost: false,
      atlasStale: false,
      canvas: { hidden: false, style: {} },
      release: () => calls.push("release"),
      draw: () => calls.push("draw"),
      drawNow: () => calls.push("drawNow"),
      destroy: () => calls.push("destroy"),
    };
    renderer["gpuShown"] = true;
    return { renderer, container, state, calls };
  });
  type Terminal = (typeof terminals)[number];
  /** The resize observer pass the browser runs before the next paint: each observer once, with its targets among `which`. */
  const layout = (which: readonly Terminal[], laidOut: boolean) => {
    for (const terminal of which) terminal.state.laidOut = laidOut;
    for (const observer of observers) {
      const entries = which.filter((t) => observer.targets.has(t.container)).map((t) => ({ target: t.container }));
      if (entries.length > 0) observer.callback(entries);
    }
  };
  const hide = (which: readonly Terminal[]) => {
    layout(which, false);
    for (const terminal of which) (terminal.renderer["releaseBitmaps"] as () => void).call(terminal.renderer);
  };
  return { terminals, layout, hide };
}

test("a terminal out of layout keeps its canvases until it has stayed hidden for the release delay, then frees them", () => {
  const {
    terminals: [terminal],
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  expect(terminal.calls).toEqual([]);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS - 1);
  expect(terminal.calls).toEqual([]);
  expect(terminal.renderer["bitmapsReleased"]).toBe(false);

  jest.advanceTimersByTime(1);
  expect(terminal.calls).toEqual(["release"]);
  expect(terminal.renderer["bitmapsReleased"]).toBe(true);
});

test("a terminal shown again before the delay runs out keeps its canvas: nothing is freed, reallocated or drawn again", () => {
  const {
    terminals: [terminal],
    layout,
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS / 2);
  layout([terminal], true);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS * 2);

  expect(terminal.calls).toEqual([]);
  expect(terminal.renderer["bitmapsReleased"]).toBe(false);
});

test("hidden, shown and hidden again, a terminal waits the whole delay from the last time it was hidden", () => {
  const {
    terminals: [terminal],
    layout,
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS - 100);
  layout([terminal], true);
  hide([terminal]);
  jest.advanceTimersByTime(100);
  expect(terminal.calls).toEqual([]);

  jest.advanceTimersByTime(BITMAP_RELEASE_MS - 100);
  expect(terminal.calls).toEqual(["release"]);
});

test("a hidden terminal paused again while it waits keeps the delay it started with", () => {
  const {
    terminals: [terminal],
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS - 1);
  // @wterm/react unpauses and pauses a hidden terminal again on every parent render (terminal-view.tsx).
  (terminal.renderer["releaseBitmaps"] as () => void).call(terminal.renderer);
  jest.advanceTimersByTime(1);
  expect(terminal.calls).toEqual(["release"]);
});

test("a document gone hidden frees a pending release at once", () => {
  const {
    terminals: [terminal],
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  (terminal.renderer["releasePendingBitmaps"] as () => void).call(terminal.renderer);
  expect(terminal.calls).toEqual(["release"]);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS);
  expect(terminal.calls).toEqual(["release"]);
});

test("a terminal destroyed while its release is pending frees nothing afterwards", () => {
  const {
    terminals: [terminal],
    hide,
  } = makeTerminals(1);
  if (!terminal) throw new Error("expected a terminal");
  hide([terminal]);
  (terminal.renderer["destroy"] as () => void).call(terminal.renderer);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS);
  expect(terminal.calls).toEqual(["destroy"]);
});

test("terminals shown again in one frame are drawn first and copied in one flush, the shared target grown once", async () => {
  const copies: unknown[] = [];
  const { terminals, layout, hide } = makeTerminals(4, {
    window: { devicePixelRatio: 1 },
    OffscreenCanvas: fakeOffscreenCanvas([]),
    document: {
      createElement: () => ({
        ...makeEl(),
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: () => copies.push(1) }),
      }),
    },
  });
  const grids = terminals.map((terminal) => {
    const grid = GpuGrid.create();
    if (!grid) throw new Error("expected a WebGL grid");
    (grid["configure"] as (cols: number, rows: number, metrics: object, palette: object) => boolean).call(
      grid,
      100,
      40,
      { charWidth: 7, rowHeight: 16, fontFamily: "monospace", fontSize: 13, lineHeight: "16px" },
      {
        fg: 0xffffff,
        bg: 0,
        cursor: 0xffffff,
        selectionBg: 0xffffff,
        selectionFg: 0,
        ansi: Array.from({ length: 16 }, () => 0),
      },
    );
    terminal.renderer["gpu"] = grid;
    return grid;
  });
  hide(terminals);
  jest.advanceTimersByTime(BITMAP_RELEASE_MS);
  const ctx = grids[0]?.["ctx"] as Record<string, unknown>;
  const flush = ctx["flush"] as () => void;
  const resize = ctx["resize"] as (width: number, height: number) => void;
  let flushes = 0;
  let resizes = 0;
  ctx["flush"] = () => {
    if ((ctx["batch"] as unknown[]).length > 0) flushes += 1;
    flush.call(ctx);
  };
  ctx["resize"] = (width: number, height: number) => {
    const target = ctx["canvas"] as { width: number; height: number };
    if (width !== target.width || height !== target.height) resizes += 1;
    resize.call(ctx, width, height);
  };
  const target = ctx["canvas"] as { width: number; height: number };
  const before = { width: target.width, height: target.height };
  copies.length = 0;
  try {
    layout(terminals, true);
    await Promise.resolve();
    await Promise.resolve();
  } finally {
    ctx["flush"] = flush;
    ctx["resize"] = resize;
    // The context outlives this file: its idle trim, on a timer armed elsewhere, finds the target as it found it.
    resize.call(ctx, before.width, before.height);
  }

  expect(copies).toHaveLength(4);
  expect(flushes).toBe(1);
  expect(resizes).toBeLessThanOrEqual(1);
  for (const grid of grids) expect((grid["canvas"] as { width: number }).width).toBe(700);
});
