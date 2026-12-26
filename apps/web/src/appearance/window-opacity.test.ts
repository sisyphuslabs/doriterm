import { describe, expect, test } from "bun:test";
import { parseAppearance, WINDOW_OPACITY } from "./stored.ts";

describe("the stored window opacity (#3459 U7)", () => {
  test("an unset opacity uses the fully opaque default", () => {
    expect(WINDOW_OPACITY.default).toBe(100);
    expect(parseAppearance({}).windowOpacity).toBeUndefined();
  });

  test("a whole percent from 20 to 100 comes back as Settings stored it", () => {
    const parsed = [20, 45, 100].map((windowOpacity) => parseAppearance({ windowOpacity }).windowOpacity);
    expect(parsed).toEqual([20, 45, 100]);
  });

  test("anything else is dropped, so the desktop shell's default applies", () => {
    const parsed = [19, 101, 45.5, "45", null].map((windowOpacity) => parseAppearance({ windowOpacity }).windowOpacity);
    expect(parsed).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
