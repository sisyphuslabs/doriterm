import { describe, expect, test } from "bun:test";
import { BUILTIN_PALETTES, resolveTheme, themeVariables } from "@doriface/ui";
import {
  MATRIX_GLYPHS,
  createMatrixState,
  drawMatrixFrame,
  glyphSizeAt,
  parseCssRgb,
  radialDistanceAt,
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
  readonly font: string;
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
    fillRect: () => undefined,
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    fillText: (glyph: string, x: number, y: number) => {
      calls.push({ glyph, x, y, fillStyle, font });
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls, clears: () => clears };
}

describe("opening-matrix-engine (inward pull-in cipher field)", () => {
  test("parseCssRgb parses #rgb, #rrggbb, #rrggbbaa, and rgb()/rgba() cleanly", () => {
    expect(parseCssRgb("#0f8")).toEqual([0, 255, 136]);
    expect(parseCssRgb("#1b2c3d")).toEqual([27, 44, 61]);
    expect(parseCssRgb("#fbfaf7ff")).toEqual([251, 250, 247]);
    expect(parseCssRgb("rgb(42, 39, 35)")).toEqual([42, 39, 35]);
    expect(parseCssRgb("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30]);
    expect(parseCssRgb("not-a-color")).toBeNull();
  });

  test("radialDistanceAt and glyphSizeAt converge monotonically inward toward the center core", () => {
    const maxR = 460;
    let prevR = Infinity;
    let prevSize = Infinity;
    for (const u of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const r = radialDistanceAt(u, maxR);
      const size = glyphSizeAt(u, 0.7);
      expect(r).toBeLessThan(prevR);
      expect(size).toBeLessThan(prevSize);
      prevR = r;
      prevSize = size;
    }
    expect(radialDistanceAt(1, maxR)).toBe(0);
  });

  test("resolveMatrixPalette reads terminal CSS custom properties and detects dark vs light terminal", () => {
    const original = globalThis.getComputedStyle;
    const vars = new Map<string, string>();
    const fakeEl = { ownerDocument: null } as unknown as Element;
    globalThis.getComputedStyle = (() => ({
      getPropertyValue: (name: string) => vars.get(name) ?? "",
    })) as unknown as typeof globalThis.getComputedStyle;

    try {
      vars.set("--term-bg", "#2e3440");
      vars.set("--term-fg", "#d8dee9");
      vars.set("--term-color-2", "#a3be8c");
      vars.set("--term-color-6", "#88c0d0");
      vars.set("--font-term", '"JetBrains Mono", monospace');

      const nord = resolveMatrixPalette(fakeEl);
      expect(nord.isLight).toBe(false);
      expect(nord.bg).toEqual([46, 52, 64]);
      expect(nord.fg).toEqual([216, 222, 233]);
      expect(nord.accentA).toEqual([163, 190, 140]);
      expect(nord.accentB).toEqual([136, 192, 208]);
      expect(nord.fontFamily).toContain("JetBrains Mono");

      vars.set("--term-bg", "#e5e9f0");
      vars.set("--term-fg", "#414858");
      const nordLight = resolveMatrixPalette(fakeEl);
      expect(nordLight.isLight).toBe(true);
      expect(relativeLuminance(nordLight.bg)).toBeGreaterThan(0.75);
      expect(relativeLuminance(nord.bg)).toBeLessThan(0.05);
    } finally {
      globalThis.getComputedStyle = original;
    }
  });

  test("stepMatrix pulls every active stream monotonically inward toward the center", () => {
    const state = createMatrixState(390, 844, 42);
    expect(state.streams.length).toBeGreaterThanOrEqual(32);
    const activeBefore = state.streams.filter(
      (stream) => stream.active && stream.progress >= 0 && stream.progress < 0.9,
    );
    expect(activeBefore.length).toBeGreaterThan(10);

    const distBefore = activeBefore.map((stream) => radialDistanceAt(stream.progress, state.maxRadius));
    stepMatrix(state);
    for (let i = 0; i < activeBefore.length; i += 1) {
      const stream = activeBefore[i];
      if (stream === undefined) continue;
      const distAfter = radialDistanceAt(stream.progress, state.maxRadius);
      expect(distAfter).toBeLessThan(distBefore[i] ?? Infinity);
    }

    // Cycling many steps respawns streams cleanly around the perimeter.
    for (let i = 0; i < 140; i += 1) stepMatrix(state);
    expect(state.streams.some((stream) => stream.active)).toBe(true);
  });

  test("drawMatrixFrame paints converging glyphs across the full radial field using theme colors", () => {
    const state = createMatrixState(390, 844, 7);
    const nordPalette: MatrixPalette = {
      bg: [46, 52, 64],
      fg: [216, 222, 233],
      accentA: [163, 190, 140],
      accentB: [136, 192, 208],
      fontFamily: "JetBrains Mono, monospace",
      isLight: false,
    };
    const fake = makeFakeContext();
    drawMatrixFrame(fake.ctx, state, nordPalette);

    expect(fake.clears()).toBe(1);
    expect(fake.calls.length).toBeGreaterThan(40);
    for (const call of fake.calls) {
      expect(MATRIX_GLYPHS).toContain(call.glyph);
      expect(call.fillStyle).toMatch(/^rgba\(/);
      expect(call.font).toContain("JetBrains Mono");
    }
    // Glyphs span both inner and outer rings around the canvas center.
    const dists = fake.calls.map((c) => Math.hypot(c.x - state.cx, c.y - state.cy));
    expect(Math.min(...dists)).toBeLessThan(90);
    expect(Math.max(...dists)).toBeGreaterThan(220);
  });

  test("adapts accurately across all 41 built-in themes including Nord, Nord Light, Night, and Day", () => {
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
        expect(fake.calls.length, `${id}: drawn glyphs`).toBeGreaterThan(40);
      }
    } finally {
      globalThis.getComputedStyle = original;
    }
  });
});
