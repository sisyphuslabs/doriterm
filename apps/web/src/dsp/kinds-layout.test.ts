import { describe, expect, test } from "bun:test";
import {
  clampShares,
  dragShares,
  extentCss,
  normalizeSizes,
  nounLabel,
  nounOf,
  paneMinFractions,
  roundShares,
} from "./kinds-layout.tsx";

describe("normalizeSizes", () => {
  test("shares missing when sizes is absent", () => {
    expect(normalizeSizes(undefined, 3)).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  test("normalizes positive numbers to one", () => {
    expect(normalizeSizes([2, 1], 2)).toEqual([2 / 3, 1 / 3]);
  });

  test("a missing, zero or negative entry takes what the others leave", () => {
    expect(normalizeSizes([0.2], 2)).toEqual([0.2, 0.8]);
    expect(normalizeSizes([0.2, 0, 0], 3)).toEqual([0.2, 0.4, 0.4]);
    expect(normalizeSizes([-1, 0.25, 0.75], 3)).toEqual([1 / 3, 1 / 6, 0.5]);
  });

  test("when the known entries leave nothing, the missing entry takes their average", () => {
    const equal = normalizeSizes([0.6, 0.6, 0], 3);
    expect(equal).toHaveLength(3);
    for (const share of equal) expect(share).toBeCloseTo(1 / 3);
    expect(normalizeSizes([2, 0], 2)).toEqual([0.5, 0.5]);
  });
});

describe("clampShares", () => {
  test("leaves shares that are already above their minimums", () => {
    expect(clampShares([0.6, 0.4], [0.2, 0.2])).toEqual([0.6, 0.4]);
  });

  test("raises a share to its minimum and takes the rest from the others", () => {
    const shares = clampShares([0.95, 0.05], [0, 0.2]);
    expect(shares[0]).toBeCloseTo(0.8);
    expect(shares[1]).toBeCloseTo(0.2);
  });

  test("applies several floors while keeping the total at one", () => {
    const shares = clampShares([0.7, 0.2, 0.1], [0, 0.3, 0.25]);
    expect(shares[1]).toBeCloseTo(0.3);
    expect(shares[2]).toBeCloseTo(0.25);
    expect(shares[0]).toBeCloseTo(0.45);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1);
  });

  test("minimums that together exceed one still make a valid split", () => {
    const shares = clampShares([0.5, 0.5], [0.8, 0.8]);
    expect(shares).toEqual([0.5, 0.5]);
  });
});

describe("dragShares", () => {
  test("moves only the two panes beside the handle", () => {
    const next = dragShares([0.3, 0.4, 0.3], 0, 0.1, [0, 0, 0]);
    expect(next[0]).toBeCloseTo(0.4);
    expect(next[1]).toBeCloseTo(0.3);
    expect(next[2]).toBeCloseTo(0.3);
  });

  test("stops at either pane's minimum", () => {
    const high = dragShares([0.5, 0.5], 0, 0.8, [0.2, 0.2]);
    expect(high[0]).toBeCloseTo(0.8);
    expect(high[1]).toBeCloseTo(0.2);
    const low = dragShares([0.5, 0.5], 0, -0.8, [0.2, 0.2]);
    expect(low[0]).toBeCloseTo(0.2);
    expect(low[1]).toBeCloseTo(0.8);
  });
});

describe("roundShares", () => {
  test("writes four decimals and keeps the sum at one", () => {
    const rounded = roundShares([1 / 3, 1 / 3, 1 / 3]);
    expect(rounded).toEqual([0.3333, 0.3333, 0.3334]);
    expect(roundShares([0.36, 0.64])).toEqual([0.36, 0.64]);
  });
});

describe("extentCss", () => {
  test("turns cells, lines and fractions into CSS", () => {
    expect(extentCss("40ch")).toBe("calc(40 * var(--sf-cw, 8px))");
    expect(extentCss("10lines")).toBe("calc(10 * var(--sf-lh, 17px))");
    expect(extentCss(0.25)).toBe("25%");
  });

  test("ignores pixel strings, negative numbers and other strings", () => {
    expect(extentCss("200px")).toBeUndefined();
    expect(extentCss(-1)).toBeUndefined();
    expect(extentCss("wide")).toBeUndefined();
  });
});

describe("paneMinFractions", () => {
  test("converts cells, lines and fractions against the split's extent", () => {
    expect(paneMinFractions(["20ch", "2lines", 0.2], 3, 400, 8, 20)).toEqual([0.4, 0.1, 0.2]);
  });

  test("applies one value to every pane, ignoring nil and objects", () => {
    expect(paneMinFractions("10ch", 2, 200, 8, 20)).toEqual([0.4, 0.4]);
    expect(paneMinFractions([null, { w: "10ch" }], 2, 200, 8, 20)).toEqual([0, 0]);
  });
});

describe("nounLabel", () => {
  test("names singular and plural nouns, with a bare count when the noun is absent", () => {
    expect(nounLabel(4, "more", nounOf("change"))).toBe("4 more changes");
    expect(nounLabel(1, "more", nounOf("change"))).toBe("1 more change");
    expect(nounLabel(2, "new", nounOf(["entry", "entries"]))).toBe("2 new entries");
    expect(nounLabel(3, "new", undefined)).toBe("3 new");
  });
});
