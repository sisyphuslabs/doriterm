import { expect, test } from "bun:test";
import { analyse, type Frame } from "./analyse.ts";

const box = (y: number) => ({ x: 0, y, width: 100, height: 20, opacity: 1 });
const path = (ys: readonly (number | null)[]): Frame[] =>
  ys.map((y, i) => ({ t: (i * 1000) / 120, drawn: y === null ? null : box(y) }));

test("an even glide has no jumps and a launch ratio near 1", () => {
  const motion = analyse(path([300, 250, 200, 150, 100, 60, 30, 10, 0, 0]));
  expect(motion.jumps).toEqual([]);
  expect(motion.launchRatio).toBe(1);
  expect(motion.largestStep).toBe(50);
});

test("a first frame that covers three times the second's ground is a pop at launch", () => {
  const motion = analyse(path([300, 150, 100, 60, 30, 10, 0]));
  expect(motion.launchRatio).toBe(3);
  expect(motion.jumps).toEqual([{ frame: 1, t: 1000 / 120, kind: "jump", step: 150 }]);
});

test("a motion cut off and restarted from elsewhere shows as a jump mid-motion", () => {
  const motion = analyse(path([300, 270, 240, 210, 300, 280, 260, 240]));
  expect(motion.jumps.map(({ frame, kind }) => ({ frame, kind }))).toEqual([{ frame: 4, kind: "jump" }]);
});

test("steps of 4 px or less never read as a jump, whatever their ratio", () => {
  expect(analyse(path([8, 4, 3, 2, 1, 0])).jumps).toEqual([]);
});

test("an element removed before its motion comes to rest vanished mid-motion; one removed at rest did not", () => {
  expect(analyse(path([300, 250, 200, null, null])).jumps).toEqual([
    { frame: 3, t: 3000 / 120, kind: "vanished", step: 0 },
  ]);
  expect(analyse(path([1, 0.8, 0.65, null])).jumps.map(({ kind }) => kind)).toEqual(["vanished"]);
  expect(analyse(path([0, 0, 0, null])).jumps).toEqual([]);
});
