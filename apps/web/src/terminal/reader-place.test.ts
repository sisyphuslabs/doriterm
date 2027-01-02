import { afterEach, expect, test } from "bun:test";
import { readerPlaceOf } from "./reader-place.ts";

const real = globalThis.getComputedStyle;
afterEach(() => {
  globalThis.getComputedStyle = real;
});

const PADDING = 8;
const ROW = 20;

/** A view scrolled to `scrollTop`, whose top line is `moved` rows further down once the history has changed. */
function placeAt(scrollTop: number, moved: number) {
  globalThis.getComputedStyle = (() => ({
    paddingTop: `${PADDING}px`,
  })) as unknown as typeof globalThis.getComputedStyle;
  const element = { scrollTop, querySelector: () => ({ getBoundingClientRect: () => ({ height: ROW }) }) };
  const bridge = {
    trackPosition: ({ row }: { row: number }) => ({ resolve: () => ({ row: row + moved, col: 0 }), dispose: () => {} }),
  };
  return readerPlaceOf({ element, bridge } as unknown as Parameters<typeof readerPlaceOf>[0]);
}

test.each([0, 3, PADDING, 100, 411])("a reader scrolled to %i stays there while their line stays", (scrollTop) => {
  expect(placeAt(scrollTop, 0)?.top()).toBe(scrollTop);
});

test("a reader goes where their line went", () => {
  expect(placeAt(108, 7)?.top()).toBe(108 + 7 * ROW);
});
