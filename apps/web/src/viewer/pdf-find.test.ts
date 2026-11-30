import { expect, test } from "bun:test";
import { boxOf, findInPages, pageText, type PdfRun } from "./pdf-find.ts";

const WIDE = new Set(["W", "M"]);
const measure = (text: string): number => [...text].reduce((sum, char) => sum + (WIDE.has(char) ? 20 : 10), 0);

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
    { str: "Release spec v2", x: 48, y: 740, width: 150, height: 20, font: "" },
    { str: "Section 1", x: 48, y: 718, width: 90, height: 11, font: "" },
  ];
  const [first, second] = findInPages([pageText(runs)], "spec").concat(findInPages([pageText(runs)], "1"));
  expect(first === undefined ? null : boxOf(runs, first)).toEqual({ x: 128, y: 740, width: 40, height: 20 });
  expect(second === undefined ? null : boxOf(runs, second)).toEqual({ x: 128, y: 718, width: 10, height: 11 });
});

test("a match is boxed by drawn glyph width, so wide letters before it push it right", () => {
  const runs: PdfRun[] = [{ str: "WWii", x: 0, y: 0, width: 60, height: 10, font: "Helvetica" }];
  const [match] = findInPages([pageText(runs)], "ii");
  expect(match === undefined ? null : boxOf(runs, match, measure)).toEqual({ x: 40, y: 0, width: 20, height: 10 });
});
