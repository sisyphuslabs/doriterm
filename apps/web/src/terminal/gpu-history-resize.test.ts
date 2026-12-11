import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom Renderer: a resize makes the history's spacers anew (setup()), so the GPU frame
 * that follows sizes them at once, at the grid's row height, however recently a frame sized the history. Left to the
 * GPU_HISTORY_SIZE_MS gate, they held no height for up to a second, and the live rows and the canvas over them sat at
 * the top of the history while the view stayed at its end: a terminal printing output went blank after each resize.
 */
const { Renderer } = (await import(join(dist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
};

const HISTORY = 500;

const element = () => ({ ...makeEl(), replaceChildren() {} });
const noop = (): void => {};

let restore = (): void => {};
afterEach(() => restore());

/** A WebGL renderer whose history was sized a moment ago at 16 px rows, just resized to 10x3 (setup() ran). */
function resized(): { readonly renderer: Record<string, unknown>; readonly frame: (rowHeight: number) => void } {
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
  renderer["_scrollbackRowHeight"] = 16;
  renderer["_gpuHistorySizedAt"] = performance.now();
  (renderer["setup"] as (cols: number, rows: number) => void).call(renderer, 10, 3);
  const core = {
    getScrollbackCount: () => HISTORY,
    isDirtyRow: () => false,
    getCursor: () => ({ row: 0, col: 0, visible: true, shape: "block", blinking: false }),
    clearDirty: noop,
  };
  const frame = (rowHeight: number): void => {
    const viewport = { live: true, rowHeight, charWidth: 7, scrollTop: 0, clientHeight: 3 * rowHeight };
    (renderer["_gpuFrame"] as (core: object, viewport: object, resized: boolean) => boolean).call(
      renderer,
      core,
      viewport,
      true,
    );
  };
  return { renderer, frame };
}

const spacers = (renderer: Record<string, unknown>): readonly (string | undefined)[] =>
  ["_scrollbackTopSpacer", "_scrollbackBottomSpacer"].map(
    (name) => (renderer[name] as { style: Record<string, string | undefined> }).style["height"],
  );

test("the GPU frame after a resize sizes the history at once, though a frame sized it under a second ago", () => {
  const { renderer, frame } = resized();
  frame(16);
  expect(spacers(renderer)).toEqual([`${HISTORY * 16}px`, "0px"]);
});

test("the GPU frame after a resize that changed the row height sizes the history at the new height", () => {
  const { renderer, frame } = resized();
  frame(18);
  expect(spacers(renderer)).toEqual([`${HISTORY * 18}px`, "0px"]);
});
