import { expect, test } from "bun:test";
import { BROWSER_ZOOM, readBrowserZoom } from "./browser-zoom.ts";

test("a browser pane's zoom is a factor inside Chromium's bounds; anything else reads as none", () => {
  expect(readBrowserZoom(1.5)).toBe(1.5);
  expect(readBrowserZoom(BROWSER_ZOOM.min)).toBe(BROWSER_ZOOM.min);
  expect(readBrowserZoom(BROWSER_ZOOM.max)).toBe(BROWSER_ZOOM.max);
  for (const bad of [undefined, null, "1.5", 0, 0.2, 5.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(readBrowserZoom(bad)).toBeNull();
  }
});
