import { describe, expect, test } from "bun:test";
import { matches } from "./palette-match.ts";

const row = { label: "Split right", group: "Actions" };

describe("the palette's matcher", () => {
  test("an empty query lists every row", () => {
    expect(matches(row, "  ")).toBe(true);
  });

  test("a word matches in the label or the group, in any case", () => {
    expect(matches(row, "SPLIT")).toBe(true);
    expect(matches(row, "actions")).toBe(true);
    expect(matches(row, "close")).toBe(false);
  });

  test("several words match when each is in the label or group, in any order", () => {
    expect(matches(row, "right split")).toBe(true);
    expect(matches(row, "actions  split")).toBe(true);
    expect(matches(row, "split left")).toBe(false);
  });
});
