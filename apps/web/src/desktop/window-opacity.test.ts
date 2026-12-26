import { expect, test } from "bun:test";
import { desktopTakesWindowOpacity, setDesktopWindowOpacity } from "./bridge.ts";

test("the window opacity goes to a shell that offers to set it, and nowhere else", () => {
  const kept: unknown[] = [];
  setDesktopWindowOpacity(40, { doriface: { setWindowOpacity: async (opacity: unknown) => kept.push(opacity) } });
  setDesktopWindowOpacity(40, {});
  setDesktopWindowOpacity(40, { doriface: { version: "0.1.0" } });
  expect(kept).toEqual([40]);
});

test("Settings offers the window opacity only in a window whose shell offers to set it", () => {
  expect(desktopTakesWindowOpacity({ doriface: { setWindowOpacity: async () => true } })).toBe(true);
  expect(desktopTakesWindowOpacity({})).toBe(false);
  expect(desktopTakesWindowOpacity({ doriface: { version: "0.1.0" } })).toBe(false);
});
