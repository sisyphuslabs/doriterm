import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type FakeGl, fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * A WebGL grid uploads the rows of its instance buffer that changed since its last frame, not the whole grid (#3664,
 * bottleneck 2: a spinner in a 236x60 pane re-sent about 340 KB every frame). A resize, a selection drawn in or out, and
 * the cursor's old and new rows are uploaded as well, since the GPU's copy differs from the cells there.
 */

interface Cursor {
  readonly row: number;
  readonly col: number;
  readonly shape: string;
  readonly visible: boolean;
  readonly focused: boolean;
}
interface Grid {
  configure(cols: number, rows: number, metrics: object, palette: object): boolean;
  updateRow(core: object, row: number): void;
  setCursor(cursor: Cursor | null): void;
  setSelection(runs: readonly { row: number; from: number; to: number }[]): void;
  draw(): void;
}

const COLS = 10;
const ROWS = 6;
/** Words per cell in the instance buffer (gpu-renderer.js STRIDE). */
const STRIDE = 6;
const ROW_WORDS = COLS * STRIDE;
const METRICS = { charWidth: 7, rowHeight: 16, fontFamily: "monospace", fontSize: 13, lineHeight: "16px" };
const PALETTE = {
  fg: 0xffffff,
  bg: 0,
  cursor: 0xffffff,
  selectionBg: 0xffffff,
  selectionFg: 0,
  ansi: Array.from({ length: 16 }, () => 0),
};
/** A core of blank cells: no glyph, so no atlas slot. */
const CORE = { getCell: () => ({ char: 32, fg: 0, bg: 0, flags: 0, width: 1 }) };
const at = (row: number, col: number): Cursor => ({ row, col, shape: "block", visible: true, focused: true });

let restoreGlobals = () => {};
/** Each test imports its own module instance: the shared WebGL context is made once per instance. */
let instance = 0;
afterEach(() => restoreGlobals());

/** A grid with every row written and one frame drawn, and the uploads (first word, words) of each frame after. */
async function drawnGrid(): Promise<{ grid: Grid; uploads: () => [number, number][] }> {
  const made: { gl: FakeGl; fire(type: string): void }[] = [];
  restoreGlobals = swapGlobals({
    window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ ...makeEl(), getContext: () => ({ drawImage() {} }) }) },
    OffscreenCanvas: fakeOffscreenCanvas(made),
  });
  const { GpuGrid } = (await import(`${join(wtermDist, "gpu-renderer.js")}?upload-${(instance += 1)}`)) as {
    GpuGrid: { create(): Grid | null };
  };
  const grid = GpuGrid.create();
  const context = made[0];
  if (grid === null || context === undefined) throw new Error("expected a grid on the shared context");
  let seen: [number, number][] = [];
  Object.assign(context.gl, {
    bufferSubData: (_target: number, offset: number, data: Uint32Array) => {
      seen.push([offset / 4, data.length]);
    },
  });
  grid.configure(COLS, ROWS, METRICS, PALETTE);
  for (let row = 0; row < ROWS; row++) grid.updateRow(CORE, row);
  grid.draw();
  return {
    grid,
    uploads: () => {
      const frame = seen;
      seen = [];
      return frame;
    },
  };
}

test("a frame after one row changed uploads that row only", async () => {
  const { grid, uploads } = await drawnGrid();
  expect(uploads()).toEqual([[0, ROWS * ROW_WORDS]]);
  grid.updateRow(CORE, 3);
  grid.draw();
  expect(uploads()).toEqual([[3 * ROW_WORDS, ROW_WORDS]]);
});

test("a cursor that moved uploads the row it left and the row it is on, and nothing else", async () => {
  const { grid, uploads } = await drawnGrid();
  uploads();
  grid.setCursor(at(1, 2));
  grid.draw();
  expect(uploads()).toEqual([[1 * ROW_WORDS, ROW_WORDS]]);
  grid.setCursor(at(4, 0));
  grid.draw();
  expect(uploads()).toEqual([
    [1 * ROW_WORDS, ROW_WORDS],
    [4 * ROW_WORDS, ROW_WORDS],
  ]);
});

test("a selection drawn in, and the frame after it is cleared, upload the whole grid", async () => {
  const { grid, uploads } = await drawnGrid();
  uploads();
  grid.setSelection([{ row: 2, from: 0, to: 4 }]);
  grid.draw();
  expect(uploads()).toEqual([[0, ROWS * ROW_WORDS]]);
  grid.setSelection([]);
  grid.draw();
  expect(uploads()).toEqual([[0, ROWS * ROW_WORDS]]);
});

test("a resize uploads the whole grid again", async () => {
  const { grid, uploads } = await drawnGrid();
  uploads();
  grid.configure(COLS, ROWS + 1, METRICS, PALETTE);
  for (let row = 0; row <= ROWS; row++) grid.updateRow(CORE, row);
  grid.draw();
  expect(uploads()).toEqual([[0, (ROWS + 1) * ROW_WORDS]]);
});
