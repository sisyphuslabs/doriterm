import { expect, test } from "bun:test";
import { clampPage } from "./pdf-paging.ts";

test("paging stays inside the document, and an empty document stays on page 1", () => {
  expect([0, 1, 7, 13].map((page) => clampPage(page, 12))).toEqual([1, 1, 7, 12]);
  expect(clampPage(5, 0)).toBe(1);
});
