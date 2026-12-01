import { expect, test } from "bun:test";
import { tooLargeMessage } from "./read-file.ts";
import { gutterChars, visibleLines } from "./text-view.tsx";

test("an oversized file names itself, its size and the one preview limit", () => {
  expect(tooLargeMessage("dump.log", 12 * 1024 * 1024)).toBe(
    "dump.log is 12.0 MB, larger than the 8.0 MB preview limit.",
  );
});

test("text draws only the lines around the viewport, clamped to the file", () => {
  expect(visibleLines(0, 400, 10)).toEqual({ first: 0, last: 10 });
  expect(visibleLines(20_000, 400, 100_000)).toEqual({ first: 960, last: 1060 });
});

test("the gutter is as wide as the last line number, and never narrower than two digits", () => {
  expect([1, 9, 99, 100, 12_345].map(gutterChars)).toEqual([2, 2, 2, 3, 5]);
});
