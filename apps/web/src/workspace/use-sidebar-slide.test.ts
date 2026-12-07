import { describe, expect, test } from "bun:test";
import { SIDEBAR_BRAND_HIDE_KEYFRAMES, SIDEBAR_BRAND_SHOW_KEYFRAMES, tabBarSlideOffset } from "./use-sidebar-slide.ts";

interface SlideCase {
  readonly name: string;
  readonly beforeLeft: number;
  readonly afterLeft: number;
  readonly contentStartX: number;
  readonly expectedOffset: number;
  readonly minLeft: number;
  readonly maxLeft: number;
}

const CASES: readonly SlideCase[] = [
  {
    name: "macOS hide from full sidebar (268 -> 106)",
    beforeLeft: 268,
    afterLeft: 106,
    contentStartX: 268,
    expectedOffset: -106,
    minLeft: 106,
    maxLeft: 268,
  },
  {
    name: "macOS show to full sidebar (106 -> 268)",
    beforeLeft: 106,
    afterLeft: 268,
    contentStartX: -268,
    expectedOffset: 106,
    minLeft: 106,
    maxLeft: 268,
  },
  {
    name: "macOS hide from 76 px rail stays stationary at 106",
    beforeLeft: 106,
    afterLeft: 106,
    contentStartX: 76,
    expectedOffset: -76,
    minLeft: 106,
    maxLeft: 106,
  },
  {
    name: "macOS show to 76 px rail stays stationary at 106",
    beforeLeft: 106,
    afterLeft: 106,
    contentStartX: -76,
    expectedOffset: 76,
    minLeft: 106,
    maxLeft: 106,
  },
  {
    name: "web/Linux hide from full sidebar (268 -> 36)",
    beforeLeft: 268,
    afterLeft: 36,
    contentStartX: 268,
    expectedOffset: -36,
    minLeft: 36,
    maxLeft: 268,
  },
  {
    name: "web/Linux show to full sidebar (36 -> 268)",
    beforeLeft: 36,
    afterLeft: 268,
    contentStartX: -268,
    expectedOffset: 36,
    minLeft: 36,
    maxLeft: 268,
  },
];

describe("tabBarSlideOffset (#3586)", () => {
  test.each(CASES)("$name glides monotonically without teleporting", (scenario) => {
    const offset = tabBarSlideOffset(scenario.beforeLeft, scenario.afterLeft, scenario.contentStartX);
    expect(offset).toBe(scenario.expectedOffset);

    // Visual left at progress p in [0, 1] stays inside [minLeft, maxLeft], starting at beforeLeft and ending at afterLeft.
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const remaining = 1 - p;
      const visualLeft = scenario.afterLeft + remaining * scenario.contentStartX + remaining * offset;
      expect(visualLeft).toBeGreaterThanOrEqual(scenario.minLeft);
      expect(visualLeft).toBeLessThanOrEqual(scenario.maxLeft);
      if (p === 0) expect(visualLeft).toBe(scenario.beforeLeft);
      if (p === 1) expect(visualLeft).toBe(scenario.afterLeft);
    }
  });
});

describe("sidebar brand fade keyframes (#3586)", () => {
  test("hide fades brand out early before crossing the stationary toggle, and show waits until clear", () => {
    const hideZero = SIDEBAR_BRAND_HIDE_KEYFRAMES.find((frame) => frame["opacity"] === 0);
    expect(hideZero?.offset).toBeLessThanOrEqual(0.4);

    const showZero = SIDEBAR_BRAND_SHOW_KEYFRAMES.findLast((frame) => frame["opacity"] === 0);
    expect(showZero?.offset).toBeGreaterThanOrEqual(0.4);
    expect(SIDEBAR_BRAND_SHOW_KEYFRAMES.at(-1)?.["opacity"]).toBe(1);
  });
});
