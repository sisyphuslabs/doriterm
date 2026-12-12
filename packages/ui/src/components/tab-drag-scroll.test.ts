import { expect, test } from "bun:test";
import { edgeScroll, edgeStep } from "./tab-drag-helpers.ts";
import { drawnOffset } from "./tab-drop-geometry.ts";

// A strip 200 px wide showing three tabs 100 px wide with a 4 px gap: 308 px of content, 108 px of scroll.
const slots = [
  { left: 0, width: 100 },
  { left: 104, width: 100 },
  { left: 208, width: 100 },
];
const CONTENT = 308;
const box = { left: 0, right: 200 };
const WIDTH = 200;

/**
 * The first tab held by its middle (x 50) at the strip's right end for `frames` frames, as tab-drag.ts scrolls it, with
 * the browser's part modelled: the drawn tab widens the scrollable content and scrollLeft stops at its end.
 */
function holdAtRightEnd(frames: number): { readonly scrollLeft: number; readonly scrollWidth: number } {
  const clientX = 195;
  const maxScroll = CONTENT - WIDTH;
  let scrollLeft = 0;
  let scrollWidth = CONTENT;
  for (let frame = 0; frame < frames; frame += 1) {
    const wanted = edgeScroll(scrollLeft, edgeStep(clientX, box), maxScroll);
    scrollLeft = Math.min(Math.max(wanted, 0), scrollWidth - WIDTH);
    const drawn = drawnOffset(slots, 0, clientX - 50 + scrollLeft);
    scrollWidth = Math.max(CONTENT, 100 + drawn);
  }
  return { scrollLeft, scrollWidth };
}

test("a tab held past the strip's end scrolls it to the last tab and no further", () => {
  expect(holdAtRightEnd(200)).toEqual({ scrollLeft: 108, scrollWidth: CONTENT });
});

test("the dragged tab is drawn no further than the first and last slots", () => {
  expect([-50, 500].map((offset) => drawnOffset(slots, 0, offset))).toEqual([0, 208]);
  expect([-500, 500].map((offset) => drawnOffset(slots, 1, offset))).toEqual([-104, 104]);
  expect([-500, 50].map((offset) => drawnOffset(slots, 2, offset))).toEqual([-208, 0]);
});
