import { expect, test } from "bun:test";
import { findInPages } from "./pdf-find.ts";

test("find lists every match across pages in reading order, ignoring case", () => {
  expect(findInPages(["Release spec", "no hit", "spec SPEC"], "Spec")).toEqual([
    { page: 1, index: 8 },
    { page: 3, index: 0 },
    { page: 3, index: 5 },
  ]);
  expect(findInPages(["anything"], "  ")).toEqual([]);
});
