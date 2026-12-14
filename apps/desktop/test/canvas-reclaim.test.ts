import { describe, expect, test } from "bun:test";
import { CANVAS_RECLAIM_FEATURE, idleCanvasFeature } from "../src/config/canvas-reclaim.ts";

describe("letting idle terminal canvases give back spare memory (#3745)", () => {
  test("is on by default on macOS", () => {
    expect(idleCanvasFeature("darwin", false)).toBe(CANVAS_RECLAIM_FEATURE);
    expect(CANVAS_RECLAIM_FEATURE).toBe("Canvas2DReclaimUnusedResources");
  });

  test("leaves a launcher's own --enable-features or --disable-features list as it is", () => {
    expect(idleCanvasFeature("darwin", true)).toBeUndefined();
  });

  test("adds nothing on Linux or Windows", () => {
    expect(idleCanvasFeature("linux", false)).toBeUndefined();
    expect(idleCanvasFeature("win32", false)).toBeUndefined();
  });
});
