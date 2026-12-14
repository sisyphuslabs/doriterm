import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom watches every terminal with one ResizeObserver: a frame that moves several
 * terminals' boxes fits all of them in one callback, then draws every grid that took a new size together, before that
 * frame paints (WTerm._renderNow), rather than in the animation frame after it. Driven through the real observer
 * callback, fit, render queue and flush; only the core's resize, the cell measure and the render phases are stand-ins.
 */

interface Terminal {
  element: object;
  autoResize: boolean;
  cols: number;
  rows: number;
  resize(cols: number, rows: number): void;
  _setupResizeObserver(): void;
  _scheduleRender(): void;
}

let restore = (): void => {};
afterEach(() => restore());

test("one observer batch fits two terminals, then draws both in one flush before the next frame, and that frame draws neither again", async () => {
  const log: string[] = [];
  const frames = new Map<number, () => void>();
  let nextFrame = 1;
  const observers: ((entries: { target: object; contentRect: { width: number; height: number } }[]) => void)[] = [];
  restore = swapGlobals({
    document: { createElement: makeEl },
    ResizeObserver: class {
      constructor(callback: (typeof observers)[number]) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
    },
    requestAnimationFrame: (callback: () => void) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  });
  const { WTerm } = (await import(`${join(wtermDist, "wterm.js")}?fit-frame`)) as { WTerm: { prototype: object } };
  const page = { visibilityState: "visible", defaultView: { devicePixelRatio: 1 } };
  const terminals = ["a", "b"].map((name) => {
    const terminal = Object.assign(Object.create(WTerm.prototype) as Terminal, {
      element: { ...makeEl(), ownerDocument: page, clientHeight: 160 },
      autoResize: true,
      cols: 20,
      rows: 10,
      _destroyed: false,
      _renderingPaused: false,
      _synchronizedOutputState: "idle",
      _probeSize: null,
      _measureCharSize: () => ({ charWidth: 7, rowHeight: 16 }),
      _isScrolledToBottom: () => false,
      _followsOutput: () => false,
      // The core takes the new size and the terminal queues its redraw, as WTerm.resize does.
      resize(this: Terminal, cols: number, rows: number) {
        log.push(`fit:${name}`);
        this.cols = cols;
        this.rows = rows;
        this["_scheduleRender"]();
      },
      _readRender: () => {
        log.push(`read:${name}`);
        return {};
      },
      _renderFrame: () => log.push(`draw:${name}`),
      _measureRenderScroll() {},
      _scrollRender() {},
      _finishRender() {},
    });
    terminal["_setupResizeObserver"]();
    return terminal;
  });
  const [observed] = observers;
  if (observers.length !== 1 || observed === undefined) throw new Error("expected one observer for every terminal");

  // A divider dragged: both terminals' boxes change in one frame, delivered in one batch.
  observed(
    terminals.map((terminal, i) => ({ target: terminal.element, contentRect: { width: 280 + i * 140, height: 160 } })),
  );
  // Both fits come before one flush (each terminal read before either draws), and both draw before the frame paints.
  expect(log).toEqual(["fit:a", "fit:b", "read:a", "read:b", "draw:a", "draw:b"]);
  expect(terminals.map((terminal) => terminal.cols)).toEqual([40, 60]);

  // The animation frame the fits queued their redraws for draws neither of them again.
  for (const frame of frames.values()) frame();
  expect(log).toEqual(["fit:a", "fit:b", "read:a", "read:b", "draw:a", "draw:b"]);
});
