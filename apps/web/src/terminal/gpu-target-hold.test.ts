import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom shared WebGL target through a move of terminal boxes (GpuGrid.holdTarget, which a
 * terminal's grid hold takes): it keeps its size, neither trimmed while no terminal draws nor shrunk by a run of small
 * flushes, so the redraw that ends the move does not grow it again; the first hold grows it once for every terminal on
 * screen, and the last one let go arms the idle trim again.
 */

interface Target {
  readonly canvas: { readonly width: number; readonly height: number };
  presentedAt: number;
  trimTimer: ReturnType<typeof setTimeout> | null;
  trim(): void;
  settle(): void;
}
interface Grid {
  readonly ctx: Target;
  configure(cols: number, rows: number, metrics: object, palette: object): boolean;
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

let cleanUp = (): void => {};
afterEach(() => cleanUp());

/**
 * Two grids of 40x10 cells (280x160 px) on a module instance of their own, each drawn and copied out alone, as panes
 * drawing on their own do: the target holds one frame at a time, 512x256.
 */
async function twoGrids(instance: string) {
  const restore = swapGlobals({
    window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ ...makeEl(), getContext: () => ({ drawImage() {} }) }) },
    OffscreenCanvas: fakeOffscreenCanvas([]),
  });
  const { GpuGrid } = (await import(`${join(wtermDist, "gpu-renderer.js")}?${instance}`)) as {
    GpuGrid: { create(): Grid | null; holdTarget(): () => void };
  };
  const grids = [GpuGrid.create(), GpuGrid.create()] as const;
  const [first, second] = grids;
  if (first === null || second === null) throw new Error("expected two grids on the shared context");
  const target = first.ctx;
  cleanUp = () => {
    if (target.trimTimer !== null) clearTimeout(target.trimTimer);
    restore();
  };
  for (const grid of [first, second]) {
    grid.configure(40, 10, METRICS, PALETTE);
    grid.draw();
    // oxlint-disable-next-line no-await-in-loop -- each frame copied out in a flush of its own
    await Promise.resolve();
  }
  const size = (): readonly number[] => [target.canvas.width, target.canvas.height];
  return { hold: () => GpuGrid.holdTarget(), grids: [first, second] as const, target, size };
}

test("a held target keeps its size through an idle trim and a run of small flushes, and the last release trims it", async () => {
  const { hold, target, size } = await twoGrids("trim");
  const releases = [hold(), hold()];
  const held = size();
  target.presentedAt = performance.now() - 2000;
  target.trim();
  for (let flush = 0; flush < 130; flush++) target.settle();
  expect(size()).toEqual(held);
  releases[0]?.();
  target.trim();
  expect(size()).toEqual(held);
  releases[1]?.();
  expect(target.trimTimer).not.toBeNull();
  target.trim();
  expect(size()).toEqual([256, 256]);
});

test("the first hold grows the target once for both grids on screen, so their redraw together grows it no more", async () => {
  const { hold, grids, size } = await twoGrids("reserve");
  expect(size()).toEqual([512, 256]);
  const release = hold();
  const reserved = size();
  expect(reserved).toEqual([512, 512]);
  // The move ends: both grids take their new sizes and draw in one task, as panes refitting together do.
  grids[0].configure(30, 10, METRICS, PALETTE);
  grids[1].configure(50, 10, METRICS, PALETTE);
  grids[0].draw();
  grids[1].draw();
  expect(size()).toEqual(reserved);
  await Promise.resolve();
  release();
});
