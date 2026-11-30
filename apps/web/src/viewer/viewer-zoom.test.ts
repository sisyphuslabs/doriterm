import { expect, test } from "bun:test";
import {
  effectiveFactor,
  FIT,
  fitFactor,
  MAX_ZOOM,
  MIN_ZOOM,
  percent,
  rotate,
  scaleZoom,
  stepZoom,
} from "./viewer-zoom.ts";

test("fit shrinks a large image into the pane, never enlarges a small one, and swaps axes when turned", () => {
  const box = { width: 400, height: 300 };
  expect(fitFactor({ width: 1600, height: 900 }, box, 0)).toBe(0.25);
  expect(fitFactor({ width: 100, height: 50 }, box, 0)).toBe(1);
  expect(fitFactor({ width: 1600, height: 900 }, box, 1)).toBeCloseTo(300 / 1600);
  expect(effectiveFactor(FIT, 0.25)).toBe(0.25);
});

test("zoom in and out walk the stops from the factor shown, and stop at the bounds", () => {
  expect(stepZoom(1, 1)).toEqual({ mode: "factor", factor: 1.25 });
  expect(stepZoom(0.3, -1)).toEqual({ mode: "factor", factor: 0.25 });
  expect(stepZoom(MAX_ZOOM, 1)).toEqual({ mode: "factor", factor: MAX_ZOOM });
  expect(stepZoom(MIN_ZOOM, -1)).toEqual({ mode: "factor", factor: MIN_ZOOM });
  expect(scaleZoom(4, 10)).toEqual({ mode: "factor", factor: MAX_ZOOM });
  expect(percent(0.256)).toBe("26%");
});

test("rotation stays within four quarter turns both ways", () => {
  expect(rotate(3, 1)).toBe(0);
  expect(rotate(0, -1)).toBe(3);
});
