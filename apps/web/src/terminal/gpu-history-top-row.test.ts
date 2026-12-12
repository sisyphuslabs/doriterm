import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom Renderer: a resize empties the grid (setup()), history rows included. A pane whose
 * height is no whole number of rows shows part of the newest history row above the live rows, right under the pane's
 * header; the GPU frame after the resize builds the history rows the view shows at its end, so that row is not bare
 * spacer until the text sync runs (TEXT_SYNC_IDLE_MS later).
 */
const { Renderer } = (await import(join(dist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
};

const HISTORY = 500;
const ROW = 17;

const page = { getSelection: () => null, addEventListener() {} };
const element = () => ({
  ...makeEl(),
  replaceChildren() {},
  insertBefore() {},
  nextSibling: null,
  ownerDocument: page,
});
const noop = (): void => {};

let restore = (): void => {};
afterEach(() => restore());

test("the GPU frame after a resize builds the newest history row a pinned view shows part of", () => {
  restore = swapGlobals({
    document: { createElement: element, createDocumentFragment: element },
    getComputedStyle: () => ({ fontFamily: "monospace", fontSize: "13px", getPropertyValue: () => "" }),
  });
  const host = makeEl();
  const renderer = new Renderer({ ...element(), parentElement: host }, { renderer: "webgl", colorHost: host });
  renderer["graphics"] = { setup: noop, reconcile: noop };
  renderer["gpu"] = {
    canvas: { hidden: true, style: {} },
    atlasStale: false,
    contextLost: false,
    configure: () => false,
    updateRow: noop,
    setCursor: noop,
    setSelection: noop,
    draw: noop,
  };
  renderer["gpuPalette"] = {};
  renderer["_updateScrollbackRow"] = noop;
  (renderer["setup"] as (cols: number, rows: number) => void).call(renderer, 10, 21);
  const core = {
    getScrollbackCount: () => HISTORY,
    isDirtyRow: () => false,
    getCursor: () => ({ row: 0, col: 0, visible: true, shape: "block", blinking: false }),
    clearDirty: noop,
  };
  // 21 rows and 15 px: the view at its end shows the bottom 15 px of the newest history row.
  const clientHeight = 21 * ROW + 15;
  const viewport = {
    live: true,
    rowHeight: ROW,
    charWidth: 7,
    scrollTop: (HISTORY + 21) * ROW - clientHeight,
    clientHeight,
    scrollbackDiscardedCount: 0,
  };
  (renderer["_gpuFrame"] as (core: object, viewport: object, resized: boolean) => boolean).call(
    renderer,
    core,
    viewport,
    true,
  );
  expect(renderer["_scrollbackKeys"]).toContain(HISTORY - 1);
  const top = (renderer["_scrollbackTopSpacer"] as { style: Record<string, string> }).style["height"];
  const mounted = (renderer["_scrollbackKeys"] as number[]).length;
  expect(top).toBe(`${(HISTORY - mounted) * ROW}px`);
});
