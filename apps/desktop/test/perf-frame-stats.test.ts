import { expect, test } from "bun:test";
import { frameStats } from "../scripts/perf/render-in-app.ts";

test("a visible phase with no frame interval fails instead of reporting 0 ms frames (#4601)", () => {
  expect(() => frameStats([])).toThrow(RangeError);
  expect(() => frameStats([10])).toThrow("recorded 1 frames: no frame interval");
});

test("one interval is every percentile", () => {
  expect(frameStats([10, 26])).toEqual({ frames: 1, p50: 16, p95: 16, max: 16 });
});

test("several intervals take nearest-rank percentiles", () => {
  expect(frameStats([10, 26, 60, 63])).toEqual({ frames: 3, p50: 16, p95: 34, max: 34 });
  expect(frameStats([0, 16, 32, 48, 64, 80, 96, 112, 128, 144, 260])).toEqual({
    frames: 10,
    p50: 16,
    p95: 116,
    max: 116,
  });
});
