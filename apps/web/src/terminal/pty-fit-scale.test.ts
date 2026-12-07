import { describe, expect, test } from "bun:test";
import { computePtyFitScale } from "./pty-fit-scale.ts";

describe("computePtyFitScale (#3406)", () => {
  test("returns scale 1 when the PTY grid already fits inside the terminal content width", () => {
    expect(computePtyFitScale(334, 33, 10, 3)).toEqual({ scale: 1, gridWidth: 330 });
    expect(computePtyFitScale(658, 65, 10, 2.625)).toEqual({ scale: 1, gridWidth: 650 });
  });

  test("returns scale 1 for zero or invalid metrics", () => {
    expect(computePtyFitScale(0, 114, 10, 3)).toEqual({ scale: 1, gridWidth: 0 });
    expect(computePtyFitScale(334, 0, 10, 3)).toEqual({ scale: 1, gridWidth: 0 });
    expect(computePtyFitScale(334, 114, 0, 3)).toEqual({ scale: 1, gridWidth: 0 });
  });

  test("scales down a PC-width PTY grid on Galaxy Z Fold 7 cover and unfolded screens so no glyph clips", () => {
    const cases = [
      { label: "cover 345@3.13", contentWidth: 319, cols: 114, charWidth: 9.90625, dpr: 3.13 },
      { label: "cover 360@3", contentWidth: 334, cols: 114, charWidth: 10, dpr: 3 },
      { label: "cover 412@2.625", contentWidth: 386, cols: 114, charWidth: 9.90625, dpr: 2.625 },
      { label: "inner 717@2.75", contentWidth: 625, cols: 114, charWidth: 10.1875, dpr: 2.75 },
      { label: "inner 750@2.625", contentWidth: 658, cols: 114, charWidth: 9.90625, dpr: 2.625 },
      { label: "inner 800@2.625", contentWidth: 708, cols: 114, charWidth: 9.90625, dpr: 2.625 },
    ] as const;

    for (const entry of cases) {
      const { scale, gridWidth } = computePtyFitScale(entry.contentWidth, entry.cols, entry.charWidth, entry.dpr);
      expect(scale).toBeGreaterThan(0);
      expect(scale).toBeLessThan(1);
      expect(gridWidth * scale).toBeLessThanOrEqual(entry.contentWidth + 1e-9);
      expect(entry.cols * entry.charWidth * scale).toBeLessThanOrEqual(entry.contentWidth + 1e-9);
    }
  });

  test("unfolded screen receives a larger fit scale than the narrow cover screen for the same PTY", () => {
    const folded = computePtyFitScale(334, 114, 10, 3);
    const unfolded = computePtyFitScale(658, 114, 10, 2.625);
    expect(unfolded.scale).toBeGreaterThan(folded.scale);
  });

  test("accounts for GPU canvas DPR rounding when computing gridWidth", () => {
    // 100 * 8.133 = 813.3; at DPR 2, Math.round(813.3 * 2) / 2 = 1627 / 2 = 813.5 > 813.3
    const res = computePtyFitScale(813.4, 100, 8.133, 2);
    expect(res.gridWidth).toBe(813.5);
    expect(res.scale).toBeCloseTo(813.4 / 813.5, 6);
  });
});
