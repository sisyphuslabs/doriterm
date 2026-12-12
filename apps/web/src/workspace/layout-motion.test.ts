import { expect, test } from "bun:test";
import { LAYOUT_MOVE, layoutMotion, layoutMoveStarted } from "./layout-motion.ts";

const media =
  (...matching: string[]) =>
  (query: string): boolean =>
    matching.includes(query);

const LAYOUT = { duration: 200, easing: "cubic-bezier(0.22, 0.61, 0.12, 1)" };
const SPLIT = { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/** A move whose end the test decides: `end` finishes it, `cancel` stops it as a retarget does. */
function move(): { readonly animation: Animation; readonly end: () => void; readonly cancel: () => void } {
  const { promise: finished, resolve, reject } = Promise.withResolvers<void>();
  finished.catch(() => {});
  return {
    animation: { finished } as unknown as Animation,
    end: () => resolve(),
    cancel: () => reject(new DOMException("cancelled", "AbortError")),
  };
}

const turns = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test("a fine pointer opens, closes, zooms and moves panes over 200 ms on the desktop layout curve", () => {
  expect(layoutMotion(null, media())).toEqual(LAYOUT);
  expect(layoutMotion(null, media("(any-hover: hover)"))).toEqual(LAYOUT);
});

test("a touch screen opens and moves panes over 240 ms on the standard curve", () => {
  expect(layoutMotion(null, media("(pointer: coarse)"))).toEqual(SPLIT);
});

test("the input that asked decides, not the device: a finger on a laptop uses touch timing, a trackpad on an iPad uses desktop layout timing", () => {
  expect(layoutMotion("touch", media())).toEqual(SPLIT);
  expect(layoutMotion("mouse", media("(pointer: coarse)"))).toEqual(LAYOUT);
  expect(layoutMotion("pen", media("(pointer: coarse)"))).toEqual(LAYOUT);
});

test("terminals hold while any pane moves, through a retarget, and let go once when the last move ends", async () => {
  const told: boolean[] = [];
  const stop = LAYOUT_MOVE.subscribe(() => told.push(LAYOUT_MOVE.active()));
  try {
    const first = move();
    const other = move();
    layoutMoveStarted(first.animation);
    layoutMoveStarted(other.animation);
    // A second command retargets the first pane: the new move starts before the old one's cancel settles.
    const retargeted = move();
    first.cancel();
    layoutMoveStarted(retargeted.animation);
    other.end();
    await turns();
    expect(LAYOUT_MOVE.active()).toBe(true);
    retargeted.end();
    await turns();
    expect(LAYOUT_MOVE.active()).toBe(false);
    expect(told).toEqual([true, false]);
  } finally {
    stop();
  }
});
