import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type FakeGl, fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * A WebGL grid draws a frame only when it would change what its canvas holds: a cursor or a selection set again as it
 * already is (the text sync, a host class change) leaves the frame there, and a changed one draws it again.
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
  setCursor(cursor: Cursor | null): void;
  setSelection(runs: readonly { row: number; from: number; to: number }[]): void;
  draw(): void;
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
const CURSOR: Cursor = { row: 0, col: 1, shape: "block", visible: true, focused: true };

let restoreGlobals = () => {};
afterEach(() => restoreGlobals());

/** A grid on a module instance of its own, and the number of instanced draws its context has made. */
async function gridWithDraws(): Promise<{ grid: Grid; draws: () => number }> {
  const made: { gl: FakeGl; fire(type: string): void }[] = [];
  restoreGlobals = swapGlobals({
    window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ ...makeEl(), getContext: () => ({ drawImage() {} }) }) },
    OffscreenCanvas: fakeOffscreenCanvas(made),
  });
  const { GpuGrid } = (await import(`${join(wtermDist, "gpu-renderer.js")}?drawn`)) as {
    GpuGrid: { create(): Grid | null };
  };
  const grid = GpuGrid.create();
  const context = made[0];
  if (grid === null || context === undefined) throw new Error("expected a grid on the shared context");
  let draws = 0;
  context.gl.drawArraysInstanced = () => {
    draws += 1;
  };
  grid.configure(4, 2, METRICS, PALETTE);
  return { grid, draws: () => draws };
}

test("a cursor or selection set again as it is draws nothing; a changed one draws the frame again", async () => {
  const { grid, draws } = await gridWithDraws();
  grid.setCursor(CURSOR);
  grid.setSelection([{ row: 0, from: 0, to: 2 }]);
  grid.draw();
  const first = draws();
  expect(first).toBeGreaterThan(0);

  grid.setCursor({ ...CURSOR });
  grid.setSelection([{ row: 0, from: 0, to: 2 }]);
  grid.draw();
  expect(draws()).toBe(first);

  grid.setCursor({ ...CURSOR, col: 2 });
  grid.draw();
  const afterCursor = draws();
  expect(afterCursor).toBeGreaterThan(first);

  grid.setSelection([{ row: 0, from: 0, to: 3 }]);
  grid.draw();
  expect(draws()).toBeGreaterThan(afterCursor);
});
