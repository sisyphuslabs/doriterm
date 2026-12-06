import { expect, test } from "bun:test";
import { layoutMotion } from "./layout-motion.ts";

const media =
  (...matching: string[]) =>
  (query: string): boolean =>
    matching.includes(query);

const SPLIT = { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" };

test("a fine pointer changes splits and moves at once, as herdr-app does", () => {
  expect(layoutMotion(null, media())).toBeNull();
  expect(layoutMotion(null, media("(any-hover: hover)"))).toBeNull();
});

test("a touch screen opens and moves panes over 240 ms on the standard curve", () => {
  expect(layoutMotion(null, media("(pointer: coarse)"))).toEqual(SPLIT);
});

test("the input that asked decides, not the device: a finger on a laptop animates, a trackpad on an iPad snaps", () => {
  expect(layoutMotion("touch", media())).toEqual(SPLIT);
  expect(layoutMotion("mouse", media("(pointer: coarse)"))).toBeNull();
  expect(layoutMotion("pen", media("(pointer: coarse)"))).toBeNull();
});
