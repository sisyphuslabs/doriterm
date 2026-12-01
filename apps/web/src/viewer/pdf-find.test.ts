import { expect, test } from "bun:test";
import { findInPages, pageText } from "./pdf-find.ts";

test("find lists every match across pages in reading order, ignoring case", () => {
  expect(findInPages(["Release spec", "no hit", "spec SPEC"], "Spec")).toEqual([
    { page: 1, index: 8, length: 4 },
    { page: 3, index: 0, length: 4 },
    { page: 3, index: 5, length: 4 },
  ]);
  expect(findInPages(["anything"], "  ")).toEqual([]);
});

test("page text skips empty runs, as the text layer draws no span for them", () => {
  expect(pageText(["Release spec v2", "", "Section 1"])).toBe("Release spec v2 Section 1");
});
