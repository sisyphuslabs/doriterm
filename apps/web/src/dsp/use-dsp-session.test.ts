import { describe, expect, test } from "bun:test";
import { dspCellSize, FALLBACK_CELL } from "./use-dsp-session.ts";

describe("dspCellSize", () => {
  test("returns FALLBACK_CELL when box is missing or not laid out", () => {
    expect(dspCellSize({ cols: 100, rows: 30 }, undefined)).toEqual({
      cols: 100,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
    expect(dspCellSize({ cols: 100, rows: 30 }, { width: 0, height: 0 })).toEqual({
      cols: 100,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
    expect(dspCellSize({ cols: 100, rows: 30 }, { width: 800, height: 0 })).toEqual({
      cols: 100,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
    expect(dspCellSize({ cols: 100, rows: 30 }, { width: 0, height: 400 })).toEqual({
      cols: 100,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
  });

  test("returns FALLBACK_CELL when cols or rows are non-positive", () => {
    expect(dspCellSize({ cols: 0, rows: 24 }, { width: 800, height: 408 })).toEqual({
      cols: 0,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
    expect(dspCellSize({ cols: 80, rows: 0 }, { width: 800, height: 408 })).toEqual({
      cols: 80,
      cellWidth: FALLBACK_CELL.width,
      cellHeight: FALLBACK_CELL.height,
    });
  });

  test("computes rounded cell dimensions for laid-out panes", () => {
    expect(dspCellSize({ cols: 100, rows: 24 }, { width: 900, height: 432 })).toEqual({
      cols: 100,
      cellWidth: 9,
      cellHeight: 18,
    });
  });
});
