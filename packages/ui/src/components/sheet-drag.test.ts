import { expect, test } from "bun:test";
import { sheetDismisses, sheetOffset } from "./sheet-drag.ts";

test("a sheet released past a third of its height is dismissed, and short of it settles back", () => {
  expect(sheetDismisses(200, 500, 0)).toBe(true);
  expect(sheetDismisses(120, 500, 0)).toBe(false);
});

test("a flick decides by its direction, whatever the distance", () => {
  expect(sheetDismisses(30, 500, 1200)).toBe(true);
  expect(sheetDismisses(300, 500, -1200)).toBe(false);
});

test("the sheet follows a finger down one for one and resists one pulling it up", () => {
  expect(sheetOffset(80)).toBe(80);
  expect(sheetOffset(-100)).toBe(-20);
});
