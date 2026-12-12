import { expect, test } from "bun:test";
import { tabWheelStep, type TabWheel } from "./tab-wheel.ts";

const PIXEL = 0;
const LINE = 1;
const MAC = { mac: true, ratio: 2 };
const OTHER = { mac: false, ratio: 1 };

/** A trackpad's event as Chromium on macOS delivers it: whole points, wheelDeltaY -3 x deltaY. */
const trackpad = (deltaX: number, deltaY: number): TabWheel => ({
  deltaX,
  deltaY,
  deltaMode: PIXEL,
  wheelDeltaY: Math.trunc(-3 * deltaY),
});

/** A sideways two-finger swipe with momentum, as recorded on a MacBook trackpad over the strip: mostly sideways, its
 * start, end and momentum tail leaning vertical by a point or two. */
const SWIPE: readonly TabWheel[] = [
  trackpad(-1, 1.5),
  trackpad(-2, 2),
  trackpad(-9, 3),
  trackpad(-24, 4),
  trackpad(-31, 3.5),
  trackpad(-18, 2),
  trackpad(-6, 2.5),
  trackpad(-2, 2),
  trackpad(-1, 1.5),
  trackpad(-1, 1),
  trackpad(0, 1),
];

/** A notch of a mouse wheel on macOS: deltaY is the accelerated line count x 40, not whole points; wheelDeltaY the notch. */
const notch = (deltaY: number): TabWheel => ({
  deltaX: 0,
  deltaY,
  deltaMode: PIXEL,
  wheelDeltaY: deltaY > 0 ? -120 : 120,
});
/** A wheel that counts lines. */
const lines = (deltaY: number): TabWheel => ({ deltaX: 0, deltaY, deltaMode: LINE });
/** A pixel wheel from a browser that gives no device sign. */
const pixels = (deltaY: number): TabWheel => ({ deltaX: 0, deltaY, deltaMode: PIXEL });

const steps = (events: readonly TabWheel[], device: { readonly mac: boolean; readonly ratio: number }): number[] => {
  const carry = { pixels: 0 };
  return events.map((event) => tabWheelStep(event, carry, device));
};

test("a sideways trackpad swipe on macOS never moves the selection, its vertical-leaning events included", () => {
  expect(steps(SWIPE, MAC).filter((step) => step !== 0)).toEqual([]);
});

test("a vertical trackpad swipe on macOS never moves the selection either: it is the strip's to scroll", () => {
  expect(steps([trackpad(0, 4), trackpad(0, 12), trackpad(0, 30), trackpad(0, 12), trackpad(0, 2)], MAC)).toEqual([
    0, 0, 0, 0, 0,
  ]);
});

test("a notched wheel on macOS steps one tab per notch, however far the system accelerates it", () => {
  // A slow notch is about 4 px (0.1 accelerated lines x 40), a quick spin hundreds; its deltaY is not whole points.
  expect(steps([notch(4.000244140625), notch(4.000244140625), notch(-121.6), notch(-760.05)], MAC)).toEqual([
    1, 1, -1, -1,
  ]);
});

test("a line-mode wheel steps exactly one tab per event, whatever its line count", () => {
  expect(steps([lines(3), lines(-3), lines(12)], OTHER)).toEqual([1, -1, 1]);
});

test("where the browser gives no device sign, pixels step a tab once half a notch has turned one way", () => {
  // A notch (100-120 px) is one step; a touchpad's small deltas add up to one step per 50 px, and a turn back starts over.
  expect(steps([pixels(100), pixels(-120)], OTHER)).toEqual([1, -1]);
  expect(steps([pixels(10), pixels(10), pixels(10), pixels(10), pixels(10), pixels(10)], OTHER)).toEqual([
    0, 0, 0, 0, 1, 0,
  ]);
  expect(steps([pixels(30), pixels(-30), pixels(30)], OTHER)).toEqual([0, 0, 0]);
});

test("a sideways-leaning event never steps and never adds to what a vertical wheel has turned", () => {
  const carry = { pixels: 0 };
  expect(tabWheelStep({ deltaX: 40, deltaY: 3, deltaMode: LINE }, carry, OTHER)).toBe(0);
  expect(tabWheelStep({ deltaX: 90, deltaY: 60, deltaMode: PIXEL }, carry, OTHER)).toBe(0);
  expect(carry.pixels).toBe(0);
});
