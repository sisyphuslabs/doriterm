import { describe, expect, test } from "bun:test";
import { type Figure, judge, median, renderRounds } from "./verdict.ts";

const figure = (value: number): Figure[] => [{ path: "Cold load", unit: "ms", better: "lower", value }];
const still = [1, -1, 0, 1, -1, 0];

describe("judge", () => {
  test("a change most rounds show, larger than twice the noise, counts in the direction of the figure", () => {
    const faster = [-20, -21, -19, -22, -18, 3];
    expect(judge(faster, still, "lower")).toBe("better");
    expect(judge(faster, still, "higher")).toBe("worse");
  });

  test("a change fewer than five of six rounds show does not count", () => {
    expect(judge([-20, -21, -19, -22, 4, 3], still, "lower")).toBe("no difference shown");
  });

  test("a change of no more than twice the noise does not count", () => {
    const noise = [10, 10, 10, 10, 10, 10];
    expect(judge([-20, -20, -20, -20, -20, -20], noise, "lower")).toBe("no difference shown");
    expect(judge([-21, -21, -21, -21, -21, -21], noise, "lower")).toBe("better");
    const upAndDown = [10, -10, 10, -10, 10, -10];
    expect(judge([-20, -20, -20, -20, -20, -20], upAndDown, "lower")).toBe("no difference shown");
  });

  test("equal rounds show no difference, and five rounds are too few", () => {
    expect(judge([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], "lower")).toBe("no difference shown");
    expect(judge([-20, -20, -20, -20, -20], [0, 0, 0, 0, 0], "lower")).toBe("too few rounds");
  });
});

test("the median of an even count is the mean of the middle two", () => {
  expect(median([4, 1, 3, 2])).toBe(2.5);
});

test("a line pairs each round's builds, and a missing figure is an error", () => {
  const rounds = [100, 200, 300, 400, 500, 600].map((base) => ({
    before: figure(base),
    after: figure(base - 50),
    again: figure(base - 49),
  }));
  expect(renderRounds(rounds)).toEqual(["| Cold load | ms | 350 | 300 | -50.0 | 1.0 | 6 | better |"]);
  expect(() => renderRounds([...rounds, { before: figure(1), after: [], again: figure(1) }])).toThrow("Cold load");
});
