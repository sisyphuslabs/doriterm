import { expect, test } from "bun:test";
import { shellLanding } from "./shell-landing.ts";

test("a swap between the phone and the desktop shell lands with one fade, no movement (#3581)", () => {
  const landing = shellLanding("wide", "compact", false);
  expect(landing).not.toBeNull();
  expect(landing?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(landing?.keyframes.some((frame) => "transform" in frame)).toBe(false);
  expect(shellLanding("compact", "medium", false)).not.toBeNull();
});

test("no landing on first mount, between the two desktop tiers, or with reduced motion", () => {
  expect(shellLanding(null, "compact", false)).toBeNull();
  expect(shellLanding("medium", "wide", false)).toBeNull();
  expect(shellLanding("compact", "compact", false)).toBeNull();
  expect(shellLanding("wide", "compact", true)).toBeNull();
});
