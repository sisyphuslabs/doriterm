import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom Renderer through a live resize (WTerm.liveResize): a view reading its history shows
 * none of its live rows, so a frame leaves them for the render the resize's end asks for rather than building them at
 * each width the drag passes. A view at its end shows them, and builds them every frame.
 */
const { Renderer } = (await import(join(dist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
};

const HISTORY = 500;
const ROW = 16;

let restore = (): void => {};
afterEach(() => restore());

const element = () => ({ ...makeEl(), replaceChildren() {} });

/** A three-row terminal drawn with the DOM over 500 lines of history; `render` returns the live rows it built. */
function terminal() {
  restore = swapGlobals({
    document: { createElement: element, createDocumentFragment: element },
    getComputedStyle: () => ({ fontFamily: "monospace", fontSize: "13px", getPropertyValue: () => "" }),
  });
  const host = makeEl();
  const renderer = new Renderer({ ...element(), parentElement: host }, { renderer: "dom", colorHost: host });
  const built: number[] = [];
  renderer["syncColorOverrides"] = () => false;
  renderer["selection"] = { beforeRender: () => null, afterRender: () => {} };
  renderer["graphics"] = { setup: () => {}, reconcile: () => {} };
  renderer["syncScrollback"] = () => {};
  renderer["syncCellCanvas"] = () => false;
  renderer["syncLiveRows"] = () => null;
  renderer["_buildRowContent"] = (_row: unknown, _cell: unknown, _cols: number, _cursor: number, index: number) =>
    void built.push(index);
  let dirty = true;
  const core = {
    getRows: () => 3,
    getCols: () => 10,
    getScrollbackCount: () => HISTORY,
    isDirtyRow: () => dirty,
    getCursor: () => ({ row: 2, col: 0, visible: true, shape: "block", blinking: false }),
    clearDirty: () => {
      dirty = false;
    },
  };
  const render = (scrollTop: number, liveResize: boolean): readonly number[] => {
    built.length = 0;
    const viewport = { live: false, liveResize, rowHeight: ROW, charWidth: 7, scrollTop, clientHeight: 3 * ROW };
    (renderer["render"] as (core: object, viewport: object) => void).call(renderer, core, viewport);
    return [...built];
  };
  return { render, write: () => void (dirty = true) };
}

test("a live resize of a view reading its history leaves its live rows for the render after it", () => {
  const { render } = terminal();
  expect(render(0, true)).toEqual([]);
  expect(render(0, false)).toEqual([0, 1, 2]);
});

test("a live resize of a view at its end builds its live rows every frame", () => {
  const { render, write } = terminal();
  expect(render(HISTORY * ROW, true)).toEqual([0, 1, 2]);
  write();
  expect(render(HISTORY * ROW, true)).toEqual([0, 1, 2]);
});
