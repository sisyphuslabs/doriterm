import { describe, expect, test } from "bun:test";
import { BUILTIN_PALETTES, resolveTheme, themeVariables } from "@doriface/ui";
import {
  MATRIX_COL_PITCH,
  MATRIX_GLYPHS,
  createMatrixState,
  drawMatrixFrame,
  parseCssRgb,
  relativeLuminance,
  resolveMatrixPalette,
  stepMatrix,
  type MatrixPalette,
} from "./opening-matrix-engine.ts";

interface DrawCall {
  readonly glyph: string;
  readonly x: number;
  readonly y: number;
  readonly fillStyle: string;
}

function makeFakeContext() {
  const calls: DrawCall[] = [];
  let clears = 0;
  let fillStyle = "";
  let font = "";
  const ctx = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get font() {
      return font;
    },
    set font(value: string) {
      font = value;
    },
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    clearRect: () => {
      clears += 1;
    },
    fillText: (glyph: string, x: number, y: number) => {
      calls.push({ glyph, x, y, fillStyle });
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls, clears: () => clears, font: () => font };
}

function parseAlpha(rgba: string): number {
  const match = /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/.exec(rgba);
  return match === null ? 0 : Number(match[1]);
}

describe("opening-matrix-engine", () => {
  test("parseCssRgb parses #rgb, #rrggbb, #rrggbbaa, and rgb()/rgba() cleanly", () => {
    expect(parseCssRgb("#0f8")).toEqual([0, 255, 136]);
    expect(parseCssRgb("#1b2c3d")).toEqual([27, 44, 61]);
    expect(parseCssRgb("#fbfaf7ff")).toEqual([251, 250, 247]);
    expect(parseCssRgb("rgb(42, 39, 35)")).toEqual([42, 39, 35]);
    expect(parseCssRgb("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30]);
    expect(parseCssRgb("not-a-color")).toBeNull();
  });

  test("resolveMatrixPalette reads terminal CSS custom properties and detects dark vs light terminal", () => {
    const original = globalThis.getComputedStyle;
    const vars = new Map<string, string>();
    const fakeEl = { ownerDocument: null } as unknown as Element;
    globalThis.getComputedStyle = (() => ({
      getPropertyValue: (name: string) => vars.get(name) ?? "",
    })) as unknown as typeof globalThis.getComputedStyle;

    try {
      vars.set("--term-bg", "#141519");
      vars.set("--term-fg", "#e6e3dd");
      vars.set("--term-color-2", "#4ec970");
      vars.set("--term-color-6", "#56b6c2");
      vars.set("--font-term", '"JetBrains Mono", monospace');

      const dark = resolveMatrixPalette(fakeEl);
      expect(dark.isLight).toBe(false);
      expect(dark.bg).toEqual([20, 21, 25]);
      expect(dark.fg).toEqual([230, 227, 221]);
      expect(dark.accentA).toEqual([78, 201, 112]);
      expect(dark.accentB).toEqual([86, 182, 194]);
      expect(dark.fontFamily).toContain("JetBrains Mono");

      vars.set("--term-bg", "#fbfaf7");
      vars.set("--term-fg", "#2a2723");
      const light = resolveMatrixPalette(fakeEl);
      expect(light.isLight).toBe(true);
      expect(light.bg).toEqual([251, 250, 247]);
      expect(light.fg).toEqual([42, 39, 35]);
      expect(relativeLuminance(light.bg)).toBeGreaterThan(0.8);
      expect(relativeLuminance(dark.bg)).toBeLessThan(0.05);
    } finally {
      globalThis.getComputedStyle = original;
    }
  });

  test("createMatrixState pre-warms columns and stepMatrix advances drops downward deterministically", () => {
    const state = createMatrixState(390, 844, 42);
    expect(state.cols).toBe(Math.floor(390 / MATRIX_COL_PITCH));
    expect(state.columns.length).toBe(state.cols);
    const activeBefore = state.columns.filter((col) => col.active);
    expect(activeBefore.length).toBeGreaterThan(0);

    const headsBefore = activeBefore.map((col) => col.head);
    stepMatrix(state);
    const moved = activeBefore.filter((col, index) => col.head > (headsBefore[index] ?? 0));
    expect(moved.length).toBe(activeBefore.length);

    // Stepping many ticks cycles drops cleanly through cooldown and back to active.
    for (let i = 0; i < 120; i += 1) stepMatrix(state);
    expect(state.columns.some((col) => col.active)).toBe(true);
  });

  test("drawMatrixFrame draws theme-tinted glyphs and attenuates the center pill halo", () => {
    const state = createMatrixState(390, 844, 7);
    const darkPalette: MatrixPalette = {
      bg: [20, 21, 25],
      fg: [230, 227, 221],
      accentA: [78, 201, 112],
      accentB: [86, 182, 194],
      fontFamily: "JetBrains Mono, monospace",
      isLight: false,
    };
    const fake = makeFakeContext();
    drawMatrixFrame(fake.ctx, state, darkPalette);

    expect(fake.clears()).toBe(1);
    expect(fake.font()).toContain("JetBrains Mono");
    expect(fake.calls.length).toBeGreaterThan(20);
    for (const call of fake.calls) {
      expect(MATRIX_GLYPHS).toContain(call.glyph);
      expect(call.fillStyle).toMatch(/^rgba\(/);
    }

    // Center-halo glyphs (behind the Opening… pill) are softer than outer-field peaks.
    const cx = 390 / 2;
    const cy = 844 / 2;
    const centerAlphas = fake.calls
      .filter((call) => Math.abs(call.x - cx) < 60 && Math.abs(call.y - cy) < 25)
      .map((call) => parseAlpha(call.fillStyle));
    const outerAlphas = fake.calls
      .filter((call) => Math.abs(call.y - cy) > 120 && call.y > 140 && call.y < 700)
      .map((call) => parseAlpha(call.fillStyle));

    if (centerAlphas.length > 0 && outerAlphas.length > 0) {
      expect(Math.max(...centerAlphas)).toBeLessThan(Math.max(...outerAlphas));
    }
  });

  test("adapts accurately across all built-in themes including Nord, Nord Light, Night, and Day", () => {
    const original = globalThis.getComputedStyle;
    let activeVars: Record<string, string> = {};
    const fakeEl = { ownerDocument: null } as unknown as Element;
    globalThis.getComputedStyle = (() => ({
      getPropertyValue: (name: string) => activeVars[name.replace(/^--/, "")] ?? "",
    })) as unknown as typeof globalThis.getComputedStyle;

    try {
      const state = createMatrixState(390, 844, 19);
      for (const [id, paletteDef] of Object.entries(BUILTIN_PALETTES)) {
        const resolved = resolveTheme(paletteDef);
        activeVars = themeVariables(resolved);
        const palette = resolveMatrixPalette(fakeEl);
        expect(palette.isLight, `${id}: isLight`).toBe(resolved.light);
        const expectedBg = parseCssRgb(activeVars["term-bg"] ?? "");
        const expectedFg = parseCssRgb(activeVars["term-fg"] ?? "");
        expect(expectedBg, `${id}: term-bg parses`).not.toBeNull();
        expect(expectedFg, `${id}: term-fg parses`).not.toBeNull();
        if (expectedBg !== null) expect(palette.bg, `${id}: bg`).toEqual(expectedBg);
        if (expectedFg !== null) expect(palette.fg, `${id}: fg`).toEqual(expectedFg);

        const fake = makeFakeContext();
        drawMatrixFrame(fake.ctx, state, palette);
        expect(fake.calls.length, `${id}: drawn glyphs`).toBeGreaterThan(20);
      }
    } finally {
      globalThis.getComputedStyle = original;
    }
  });
});
