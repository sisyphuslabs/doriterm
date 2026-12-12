import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type FakeGl, fakeOffscreenCanvas, makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom GlyphAtlas uploads to its texture only the rows glyphs were drawn in since the last
 * bind, not the whole canvas: each upload skips that many rows of the canvas (UNPACK_SKIP_ROWS), writes them at the same
 * offset in the texture, and puts the skip back to zero. A clear or a growth takes every row again.
 */
const { GpuGrid } = (await import(join(dist, "gpu-renderer.js"))) as { GpuGrid: { create(): Grid | null } };

interface Grid {
  configure(cols: number, rows: number, metrics: object, palette: object): boolean;
  destroy(): void;
}

interface Atlas {
  readonly gl: FakeGl;
  readonly height: number;
  readonly slotH: number;
  readonly slotsPerRow: number;
  readonly nextSlot: number;
  slot(text: string, bold: boolean, italic: boolean, wide: boolean): number;
  clear(): void;
  bind(unit: number): void;
}

let restore: () => void = () => {};
let grid: Grid | null = null;

beforeEach(() => {
  restore = swapGlobals({
    window: { devicePixelRatio: 1 },
    document: {
      createElement: () => ({
        ...makeEl(),
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        append() {},
        getBoundingClientRect: () => ({ top: 0 }),
      }),
      body: { appendChild() {} },
      fonts: { status: "loaded" },
    },
    OffscreenCanvas: fakeOffscreenCanvas([]),
  });
});

afterEach(() => {
  grid?.destroy();
  grid = null;
  restore();
});

let fonts = 0;

/**
 * A new atlas, bound once and with that first full upload's records cleared. Atlases are shared by font, so each takes a
 * font of its own: one another test drew in would carry its glyphs over. The WebGL context is shared too, so its records
 * start empty here.
 */
function boundAtlas(): Atlas {
  grid = GpuGrid.create();
  if (!grid) throw new Error("expected GpuGrid");
  grid.configure(
    4,
    2,
    { charWidth: 7, rowHeight: 16, fontFamily: `atlas-upload-${String(fonts++)}`, fontSize: 13, lineHeight: "16px" },
    {
      fg: 0xffffff,
      bg: 0x000000,
      cursor: 0xffffff,
      selectionBg: 0xffffff,
      selectionFg: 0x000000,
      ansi: Array.from({ length: 16 }, () => 0),
    },
  );
  const atlas = Reflect.get(grid, "atlas") as Atlas;
  atlas.gl.uploads.length = 0;
  atlas.bind(0);
  expect(atlas.gl.uploads).toEqual(["skip:0", "upload:0+256", "skip:0"]);
  atlas.gl.uploads.length = 0;
  return atlas;
}

let drawn = 0;

/** Draws glyphs the atlas has not seen until its next free slot is the first of slot row `row`. */
function fillTo(atlas: Atlas, row: number): void {
  while (atlas.nextSlot < atlas.slotsPerRow * row) atlas.slot(`g${String(drawn++)}`, false, false, false);
}

function draw(atlas: Atlas, count: number): void {
  for (let i = 0; i < count; i++) atlas.slot(`g${String(drawn++)}`, false, false, false);
}

test("a glyph drawn in a later slot row uploads that row alone, at its own offset", () => {
  const atlas = boundAtlas();
  fillTo(atlas, 1);
  atlas.bind(0);
  atlas.gl.uploads.length = 0;

  draw(atlas, 1);
  atlas.bind(0);
  const y = atlas.slotH;
  expect(atlas.gl.uploads).toEqual([`skip:${String(y)}`, `upload:${String(y)}+${String(atlas.slotH)}`, "skip:0"]);
});

test("glyphs drawn in several slot rows before a bind upload the band that holds them all, once", () => {
  const atlas = boundAtlas();
  fillTo(atlas, 1);
  atlas.bind(0);
  atlas.gl.uploads.length = 0;

  draw(atlas, atlas.slotsPerRow * 2 + 1);
  atlas.bind(0);
  const y = atlas.slotH;
  expect(atlas.gl.uploads).toEqual([`skip:${String(y)}`, `upload:${String(y)}+${String(atlas.slotH * 3)}`, "skip:0"]);
});

test("a bind with no glyph drawn since the last uploads nothing", () => {
  const atlas = boundAtlas();
  draw(atlas, 3);
  atlas.bind(0);
  atlas.gl.uploads.length = 0;

  atlas.bind(0);
  expect(atlas.gl.uploads).toEqual([]);
});

test("a cleared atlas uploads every row", () => {
  const atlas = boundAtlas();
  fillTo(atlas, 2);
  atlas.bind(0);
  atlas.gl.uploads.length = 0;

  atlas.clear();
  atlas.bind(0);
  expect(atlas.gl.uploads).toEqual(["skip:0", `upload:0+${String(atlas.height)}`, "skip:0"]);
});

test("an atlas that grew uploads every row of its new height", () => {
  const atlas = boundAtlas();
  const before = atlas.height;
  fillTo(atlas, before / atlas.slotH);
  draw(atlas, 1);
  expect(atlas.height).toBe(before * 2);

  atlas.bind(0);
  expect(atlas.gl.uploads).toEqual(["skip:0", `upload:0+${String(before * 2)}`, "skip:0"]);
});
