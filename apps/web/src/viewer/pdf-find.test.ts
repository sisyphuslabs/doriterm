import { expect, test } from "bun:test";
import { boxOf, findInPages, pageText, type PdfRun } from "./pdf-find.ts";

test("find lists every match across pages in reading order, ignoring case", () => {
  expect(findInPages(["Release spec", "no hit", "spec SPEC"], "Spec")).toEqual([
    { page: 1, index: 8, length: 4 },
    { page: 3, index: 0, length: 4 },
    { page: 3, index: 5, length: 4 },
  ]);
  expect(findInPages(["anything"], "  ")).toEqual([]);
});

test("a match is boxed over its characters in the run it starts in", () => {
  const runs: PdfRun[] = [
    { str: "Release spec v2", x: 48, y: 740, width: 150, height: 20 },
    { str: "Section 1", x: 48, y: 718, width: 90, height: 11 },
  ];
  const [first, second] = findInPages([pageText(runs)], "spec").concat(findInPages([pageText(runs)], "1"));
  expect(first === undefined ? null : boxOf(runs, first)).toEqual({ x: 128, y: 740, width: 40, height: 20 });
  expect(second === undefined ? null : boxOf(runs, second)).toEqual({ x: 128, y: 718, width: 10, height: 11 });
});
