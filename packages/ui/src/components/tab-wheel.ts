import { scrollsByPixels } from "../lib/wheel-device.ts";

/** The parts of a wheel event the tab strip reads. */
export interface TabWheel {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly wheelDeltaY?: number;
}

/** Pixels a pixel-mode wheel has turned in one direction without stepping yet, carried across events. */
export interface WheelCarry {
  pixels: number;
}

/** Half a notch of the platforms that tell no device apart (a notch is 100-120 px there): one step's worth of pixels. */
const STEP_PIXELS = 50;

/**
 * Which way a wheel event over the tab strip moves the selection: -1 the previous tab, 1 the next, 0 not at all (#3671).
 * A notched wheel steps one tab per notch, as herdr-app's strip (#466 item 8). A trackpad or Magic Mouse never steps: a
 * gesture streams dozens of events, momentum included, and a sideways swipe's start, end and tail lean vertical by a
 * point or two, so stepping on each made the selection race across tabs and the strip jump to every one of them while
 * it also scrolled. Its gesture is left to the strip's native scroll, 1:1 with the fingers. Where the browser tells no
 * device apart (Firefox's pixel mode, Chromium off macOS) a pixel wheel steps once half a notch has turned one way.
 * Sideways-leaning events never step nor count.
 */
export function tabWheelStep(
  event: TabWheel,
  carry: WheelCarry,
  device: { readonly mac: boolean; readonly ratio: number },
): -1 | 0 | 1 {
  const { deltaX, deltaY } = event;
  if (Math.abs(deltaY) < 1 || Math.abs(deltaX) > Math.abs(deltaY)) return 0;
  const direction = deltaY > 0 ? 1 : -1;
  if (event.deltaMode !== WHEEL_PIXELS) {
    carry.pixels = 0;
    return direction;
  }
  if (device.mac && event.wheelDeltaY !== undefined) return scrollsByPixels(event, device.ratio) ? 0 : direction;
  if (Math.sign(carry.pixels) !== direction) carry.pixels = 0;
  carry.pixels += deltaY;
  if (Math.abs(carry.pixels) < STEP_PIXELS) return 0;
  carry.pixels = 0;
  return direction;
}

/** `WheelEvent.DOM_DELTA_PIXEL`, spelled out so the decision runs where no WheelEvent exists. */
const WHEEL_PIXELS = 0;
