import { expect, test } from "bun:test";
import { goesBack, releaseVelocity } from "./edge-swipe-back.ts";

test("the release speed is measured over the last 100 ms, not the whole swipe", () => {
  const samples = [
    { x: 0, t: 0 },
    { x: 10, t: 400 },
    { x: 20, t: 450 },
    { x: 70, t: 500 },
  ];
  expect(releaseVelocity(samples)).toBe(600);
  expect(releaseVelocity([{ x: 5, t: 10 }])).toBe(0);
  expect(releaseVelocity([])).toBe(0);
});

test("past half the screen goes back, short of it springs back", () => {
  expect(goesBack(0.6, 0)).toBe(true);
  expect(goesBack(0.3, 0)).toBe(false);
});

test("a flick decides by its direction: a quick short swipe goes back, a quick return stays", () => {
  expect(goesBack(0.2, 900)).toBe(true);
  expect(goesBack(0.8, -900)).toBe(false);
});
