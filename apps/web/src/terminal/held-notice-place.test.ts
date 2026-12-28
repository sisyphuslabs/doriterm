import { expect, test } from "bun:test";
import { noticeTop } from "./held-notice-place.ts";

const LINE = 20;
const over = (top: number, height: number, line: number): boolean => top < line + LINE && top + height > line;

test("the notice never covers the cursor's line, wherever that is, and stays in the pane", () => {
  for (const [height, pane] of [
    [110, 800],
    [190, 420],
  ] as const)
    for (let line = 0; line + LINE <= pane; line += LINE) {
      const top = noticeTop({ top: line, height: LINE }, height, pane);
      expect([line, over(top, height, line), top >= 0 && top + height <= pane]).toEqual([line, false, true]);
    }
});

test("with the cursor's line out of sight it stands at the pane's end", () => {
  expect(noticeTop({ top: 1_500, height: LINE }, 110, 800)).toBe(noticeTop(null, 110, 800));
  expect(noticeTop(null, 110, 800)).toBeGreaterThan(600);
});
