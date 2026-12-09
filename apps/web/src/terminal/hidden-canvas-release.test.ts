import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * A terminal out of layout (a hidden tab, a pane a zoom hides) frees its canvases' bitmaps only once it has stayed out
 * of layout for BITMAP_RELEASE_MS; laid out again before then, it keeps them, so switching between tabs reallocates
 * nothing. Driven on the installed (patched) @wterm/dom with fake timers and resize observers the test runs itself.
 */

const { Renderer, BITMAP_RELEASE_MS } = (await import(join(wtermDist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
  BITMAP_RELEASE_MS: number;
};

let restoreGlobals = () => {};
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  restoreGlobals();
  jest.useRealTimers();
});

interface Observer {
  readonly callback: (entries: { target: object }[]) => void;
  readonly targets: Set<object>;
}

function makeTerminals(count: number) {
  const observers: Observer[] = [];
  restoreGlobals = swapGlobals({
    document: { createElement: makeEl },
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
