import { afterEach, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom shared WebGL target through a move of terminal boxes (GpuGrid.holdTarget, which a
 * terminal's grid hold takes): it keeps its size, neither trimmed while no terminal draws nor shrunk by a run of small
 * flushes, and grows at most once while held: tiles that do not fit it together are copied out in turns, and a tile larger
 * than it takes it to the page at once. The last hold let go arms the idle trim again.
 */

interface Target {
  readonly canvas: { readonly width: number; readonly height: number };
  resize(width: number, height: number): void;
  presentedAt: number;
  trimTimer: ReturnType<typeof setTimeout> | null;
  trim(): void;
  settle(): void;
}
interface Grid {
  readonly ctx: Target;
  readonly framed: boolean;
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
    window: { devicePixelRatio: 1, innerWidth: 1200, innerHeight: 700 },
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
  jest.useFakeTimers();
  const { hold, target, size } = await twoGrids("trim");
  const clean = cleanUp;
  cleanUp = () => {
    clean();
    jest.useRealTimers();
  };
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
  // The trim the release arms waits out the grace after it (TILE_TRIM_MS, 1000 ms).
  jest.advanceTimersByTime(999);
  expect(size()).toEqual(held);
  jest.advanceTimersByTime(1);
  expect(size()).toEqual([256, 256]);
});

test("a trim armed before the last hold is let go waits out the grace after it: a redraw then neither shrinks nor grows the target", async () => {
  jest.useFakeTimers();
  // The grids draw first at this clock's start: the idle trim is armed for TILE_TRIM_MS (1000 ms) after it.
  const { hold, grids, target } = await twoGrids("grace");
  const clean = cleanUp;
  cleanUp = () => {
    clean();
    jest.useRealTimers();
  };
  const resizes: (readonly number[])[] = [];
  const resize = target.resize.bind(target);
  target.resize = (width, height) => {
    resizes.push([width, height]);
    resize(width, height);
  };
  const draw = async () => {
    for (const grid of grids) grid.draw();
    await Promise.resolve();
  };
  // Two overlapping moves: the first grows the target to the page; the second starts before the first is let go.
  const releaseFirst = hold();
  for (const grid of grids) grid.configure(160, 30, METRICS, PALETTE);
  await draw();
  expect(resizes).toEqual([[1280, 768]]);
  jest.advanceTimersByTime(200);
  const releaseSecond = hold();
  jest.advanceTimersByTime(100);
  releaseFirst();
  // The last hold is let go at 900 ms: the grace runs to 1900 ms.
  jest.advanceTimersByTime(600);
  releaseSecond();
  // Past the trim armed at the start (1000 ms), and past where a grace from the first release would end (1300 ms).
  jest.advanceTimersByTime(500);
  expect(resizes).toEqual([[1280, 768]]);
  // The programs answer their new size inside the grace: the target keeps its size.
  for (const grid of grids) grid.configure(159, 30, METRICS, PALETTE);
  await draw();
  expect(resizes).toEqual([[1280, 768]]);
  // That redraw (1400 ms) is now the later deadline (2400 ms): past the grace's end alone, nothing is trimmed.
  jest.advanceTimersByTime(950);
  expect(resizes).toEqual([[1280, 768]]);
  jest.advanceTimersByTime(100);
  expect(resizes).toEqual([
    [1280, 768],
    [256, 256],
  ]);
  jest.advanceTimersByTime(5000);
  expect(resizes).toHaveLength(2);
});

test("a hold grows the target for no tiles that fit it one at a time: a redraw at new sizes copies them out in turns", async () => {
  const { hold, grids, size } = await twoGrids("turns");
  expect(size()).toEqual([512, 256]);
  const release = hold();
  expect(size()).toEqual([512, 256]);
  // The move ends: both grids take their new sizes (210 and 350 px, together wider than the target) and draw in one task,
  // as panes refitting together do.
  grids[0].configure(30, 10, METRICS, PALETTE);
  grids[1].configure(50, 10, METRICS, PALETTE);
  grids[0].draw();
  grids[1].draw();
  await Promise.resolve();
  expect(size()).toEqual([512, 256]);
  expect(grids.map((grid) => grid.framed)).toEqual([true, true]);
  release();
});

test("a held move whose grids follow their boxes every frame grows the target once, to the page, however far they widen", async () => {
  const { hold, grids, target } = await twoGrids("page");
  const resizes: (readonly number[])[] = [];
  const resize = target.resize.bind(target);
  target.resize = (width, height) => {
    resizes.push([width, height]);
    resize(width, height);
  };
  const release = hold();
  // A live drag of the sidebar's edge: both grids follow their boxes, the first from 40 to 160 columns (280 to 1120 px)
  // and the second from 20 to 80, both drawn each frame.
  for (let cols = 40; cols <= 160; cols += 10) {
    grids[0].configure(cols, 10, METRICS, PALETTE);
    grids[1].configure(cols / 2, 10, METRICS, PALETTE);
    grids[0].draw();
    grids[1].draw();
    // oxlint-disable-next-line no-await-in-loop -- each frame copied out in its own flush
    await Promise.resolve();
  }
  // The page is 1200x700 px; its target, 1280x768, takes any tile a terminal on it can have.
  expect(resizes).toEqual([[1280, 768]]);
  expect(grids.map((grid) => grid.framed)).toEqual([true, true]);
  release();
});

test("the redraw that settles a move, just after its hold is let go, grows the target no more", async () => {
  const { hold, grids, target } = await twoGrids("settle");
  const resizes: (readonly number[])[] = [];
  const resize = target.resize.bind(target);
  target.resize = (width, height) => {
    resizes.push([width, height]);
    resize(width, height);
  };
  const release = hold();
  // The move's last frame: both grids at 160x30 cells (1120x480 px), too wide to share a row of the target and too tall
  // to sit on two: the first takes the target to the page, the second is copied out in a turn of its own.
  for (const grid of grids) grid.configure(160, 30, METRICS, PALETTE);
  for (const grid of grids) grid.draw();
  await Promise.resolve();
  release();
  // The programs answer their new size: both grids draw again in one task.
  for (const grid of grids) grid.configure(159, 30, METRICS, PALETTE);
  for (const grid of grids) grid.draw();
  await Promise.resolve();
  expect(resizes).toEqual([[1280, 768]]);
  expect(grids.map((grid) => grid.framed)).toEqual([true, true]);
});
