import { expect, test } from "bun:test";
import { effectiveFactor, fitFactor, MAX_ZOOM, MIN_ZOOM, percent, rotate, stepZoom } from "./viewer-zoom.ts";

test("fit shrinks a large image into the pane, never enlarges a small one, and swaps axes when turned", () => {
  const box = { width: 400, height: 300 };
  expect(fitFactor({ width: 1600, height: 900 }, box, 0)).toBe(0.25);
  expect(fitFactor({ width: 100, height: 50 }, box, 0)).toBe(1);
  expect(fitFactor({ width: 1600, height: 900 }, box, 90)).toBeCloseTo(300 / 1600);
});

test("a stored zoom draws at fit, at actual size, or at its factor clamped to the bounds", () => {
  expect(effectiveFactor("fit", 0.25)).toBe(0.25);
  expect(effectiveFactor("actual", 0.25)).toBe(1);
  expect(effectiveFactor(40, 0.25)).toBe(MAX_ZOOM);
  expect(percent(0.256)).toBe("26%");
});

test("zoom in and out walk the stops from the factor shown, and stop at the bounds", () => {
  expect(stepZoom(1, 1)).toBe(1.25);
  expect(stepZoom(0.3, -1)).toBe(0.25);
  expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
  expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
});

test("rotation turns in quarter turns of degrees both ways", () => {
  expect(rotate(270, 1)).toBe(0);
  expect(rotate(0, -1)).toBe(270);
  expect(rotate(90, 1)).toBe(180);
});
