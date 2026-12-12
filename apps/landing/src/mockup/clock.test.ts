import { describe, expect, test } from "bun:test";
import { frozenAt, linesUntil, stepAt, typed } from "./clock.ts";

describe("scene time", () => {
  test("?t= holds a scene at a whole number of ms, and nothing else does", () => {
    expect(frozenAt("?view=files&t=4200")).toBe(4200);
    expect(frozenAt("?view=files")).toBeNull();
    expect(frozenAt("?t=-1")).toBeNull();
    expect(frozenAt("?t=4.2")).toBeNull();
  });

  test("typing starts at its time and adds a character every perChar ms", () => {
    expect(typed("bun run dev", 300, 299, 90)).toBe("");
    expect(typed("bun run dev", 300, 300, 90)).toBe("b");
    expect(typed("bun run dev", 300, 300 + 90 * 3, 90)).toBe("bun ");
    expect(typed("bun run dev", 300, 99_999, 90)).toBe("bun run dev");
  });

  test("the step is the last start reached", () => {
    expect(stepAt([900, 6_600], 0)).toBe(-1);
    expect(stepAt([900, 6_600], 900)).toBe(0);
    expect(stepAt([900, 6_600], 6_599)).toBe(0);
    expect(stepAt([900, 6_600], 6_600)).toBe(1);
  });

  test("lines appear at their own times", () => {
    const lines = [
      [0, "a"],
      [500, "b"],
      [1_000, "c"],
    ] as const;
    expect(linesUntil(lines, 499)).toEqual(["a"]);
    expect(linesUntil(lines, 1_000)).toEqual(["a", "b", "c"]);
  });
});
