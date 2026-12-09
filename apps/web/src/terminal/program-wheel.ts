import type { WTerm } from "@wterm/react";
import { useEffect } from "react";

/**
 * Chromium's pixels for one line of a notched wheel. On macOS it multiplies the system's accelerated line count by 40
 * (`components/input/web_input_event_builders_mac.mm`), so a slow notch arrives as about 4 px and a quick spin as
 * hundreds; elsewhere a notch is about 100-120 px with no acceleration.
 */
const PIXELS_PER_LINE = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac") ? 40 : 120;

/**
 * Whether a wheel comes from a device that scrolls by pixels, a trackpad or a Magic Mouse, with its momentum. On macOS,
 * Chromium derives the legacy `wheelDeltaY` of such a wheel from its pixels: ticks of 40 px × 120 / devicePixelRatio,
 * truncated, so -3 × `deltaY` to within one, and its `deltaY` is whole points. A notched wheel's counts its notches
 * apart from its accelerated `deltaY`, which a quick spin can bring within one of that too, but its `deltaY` is the
 * system's fractional line count × 40 and not whole points. Other platforms' Chromium and Firefox give no such sign,
 * and their trackpads count as notched.
 */
function scrollsByPixels(event: WheelEvent): boolean {
  const legacy = (event as WheelEvent & { readonly wheelDeltaY?: number }).wheelDeltaY;
  const points = event.deltaY * devicePixelRatio;
  return (
    legacy !== undefined && Math.abs(legacy + 3 * event.deltaY) <= 1 && Math.abs(points - Math.round(points)) < 0.001
  );
}

/** How far above the end of history WTerm still counts as the live end, where it reports a wheel (`input.js`). */
const LIVE_END_TOLERANCE = 5;

/** The mouse encodings WTerm writes a report in; under any other it reports nothing. */
const REPORTED_ENCODINGS = new Set(["sgr", "sgr-pixels", "x10", "utf8", "urxvt"]);

/**
 * The last 1-based cell an encoding can name, as WTerm drops a report past it: x10 writes a cell as one byte + 32,
 * which past 95 is not ASCII and needs `onBinary` to be sent, and stops at 223; utf8 stops at 2015.
 */
function lastCell(encoding: string, binary: boolean): number {
  if (encoding === "x10") return binary ? 223 : 95;
  return encoding === "utf8" ? 2015 : Number.POSITIVE_INFINITY;
}

/**
 * Scales the wheel reports a program that tracks the mouse receives (#3607). WTerm reports each wheel event once,
 * whatever its size, so a quick spin scrolled a program no further than a slow notch, a trackpad's momentum scrolled it
 * at one steady pace until it stopped, and Scroll sensitivity never reached it. A notched wheel's event is worth at
 * least one report, or its accelerated line count when larger; a trackpad's is worth the rows its pixels cover, so its
 * momentum slows as the system slows it. Either is times the sensitivity; fractions carry over to the next event in the
 * same direction, and one event sends at most a screenful. The event
 * itself is the first report, and extra ones go to the renderer as copies of it, as touch-wheel.ts sends a swipe's
 * notches. Wheels WTerm does not report (into history, Shift+wheel over history, past the grid or the cells its mouse
 * encoding can name, horizontal), read-only browsing and the notches this page sends itself are left alone.
 */
export function useProgramWheel(wt: WTerm | null, multiplier: number, browsing: boolean): void {
  useEffect(
    () => (wt === null || browsing ? undefined : attachProgramWheel(wt, multiplier)),
    [wt, multiplier, browsing],
  );
}

/**
 * The grid's first row when WTerm reports this wheel to the program, by the checks its `handleMouse` makes before it
 * encodes one; null when it reports nothing.
 */
function reportedRow(
  event: WheelEvent,
  { element, onBinary }: Pick<WTerm, "element" | "onBinary">,
  bridge: NonNullable<WTerm["bridge"]>,
): DOMRect | null {
  const encoding = bridge.mouseEncoding?.() ?? (bridge.mouseSgr?.() ? "sgr" : null);
  if (
    (bridge.mouseTracking?.() ?? 0) === 0 ||
    encoding === null ||
    !REPORTED_ENCODINGS.has(encoding) ||
    event.deltaY === 0 ||
    Math.abs(event.deltaX) > Math.abs(event.deltaY)
  )
    return null;
  const max = element.scrollHeight - element.clientHeight;
  if (max > 0 && (event.shiftKey || max - element.scrollTop > LIVE_END_TOLERANCE)) return null;
  const row = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
  const cellWidth = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
  if (row === undefined || !(cellWidth > 0)) return null;
  const x = event.clientX - row.left;
  const y = event.clientY - row.top;
  if (x < 0 || x >= cellWidth * bridge.getCols() || y < 0 || y >= row.height * bridge.getRows()) return null;
  const last = encoding === "sgr-pixels" ? Number.POSITIVE_INFINITY : lastCell(encoding, onBinary !== null);
  return Math.floor(x / cellWidth) + 1 <= last && Math.floor(y / row.height) + 1 <= last ? row : null;
}

/** Wires one terminal for the scaling the hook above describes and returns what unwires it. */
export function attachProgramWheel(
  wt: Pick<WTerm, "element" | "bridge" | "onBinary">,
  multiplier: number,
  pixelsPerLine = PIXELS_PER_LINE,
): () => void {
  const { element } = wt;
  let owed = 0;
  let direction = 0;
  const wheel = (event: WheelEvent): void => {
    if (!event.isTrusted) return;
    // Read deltaMode first: some browsers expose deltas in different units when it goes unread.
    const mode = event.deltaMode;
    const { deltaY } = event;
    const bridge = wt.bridge;
    const row = bridge === null ? null : reportedRow(event, wt, bridge);
    if (bridge === null || row === null) {
      owed = 0;
      direction = 0;
      return;
    }
    if (Math.sign(deltaY) !== direction) {
      direction = Math.sign(deltaY);
      owed = 0;
    }
    const pixels = Math.abs(deltaY);
    const lines =
      mode !== WheelEvent.DOM_DELTA_PIXEL
        ? 1
        : scrollsByPixels(event)
          ? pixels / row.height
          : Math.max(1, pixels / pixelsPerLine);
    owed += lines * multiplier;
    const whole = Math.floor(owed);
    owed -= whole;
    const reports = Math.min(whole, bridge.getRows());
    if (reports === 0) {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    const copy: WheelEventInit = {
      deltaY,
      deltaMode: mode,
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      bubbles: true,
      cancelable: true,
    };
    for (let report = 1; report < reports; report++) element.dispatchEvent(new WheelEvent("wheel", copy));
  };
  element.addEventListener("wheel", wheel, { capture: true, passive: false });
  return () => element.removeEventListener("wheel", wheel, true);
}
