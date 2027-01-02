import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { holdWhileScreenMoves, SCREEN_SETTLE_MS } from "./screen-settle.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

function rig() {
  const page = new EventTarget();
  const keyboard = new EventTarget();
  const heard: string[] = [];
  const stop = holdWhileScreenMoves(
    [page, keyboard],
    () => heard.push("hold"),
    () => heard.push("release"),
  );
  return { page, keyboard, heard, stop };
}
const step = (screen: EventTarget) => screen.dispatchEvent(new Event("resize"));

test("a keyboard sliding up is one hold, released once it has stood still (#5902)", () => {
  const { page, keyboard, heard } = rig();
  for (let at = 0; at < 12; at += 1) {
    step(at % 2 === 0 ? keyboard : page);
    jest.advanceTimersByTime(20);
  }
  jest.advanceTimersByTime(SCREEN_SETTLE_MS - 21);
  expect(heard).toEqual(["hold"]);
  jest.advanceTimersByTime(1);
  expect(heard).toEqual(["hold", "release"]);
  step(keyboard);
  jest.advanceTimersByTime(SCREEN_SETTLE_MS);
  expect(heard).toEqual(["hold", "release", "hold", "release"]);
});

test("a terminal that goes meanwhile lets go at once, and nothing is released later", () => {
  const { keyboard, heard, stop } = rig();
  step(keyboard);
  stop();
  expect(heard).toEqual(["hold", "release"]);
  step(keyboard);
  jest.advanceTimersByTime(SCREEN_SETTLE_MS * 2);
  expect(heard).toEqual(["hold", "release"]);
});
