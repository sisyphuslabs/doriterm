/**
 * Whether a wheel comes from a device that scrolls by pixels, a trackpad or a Magic Mouse, with its momentum. On macOS,
 * Chromium derives the legacy `wheelDeltaY` of such a wheel from its pixels: ticks of 40 px × 120 / devicePixelRatio,
 * truncated, so -3 × `deltaY` to within one, and its `deltaY` is whole points. A notched wheel's counts its notches
 * apart from its accelerated `deltaY`, which a quick spin can bring within one of that too, but its `deltaY` is the
 * system's fractional line count × 40 and not whole points. Chromium on other platforms gives another sign:
 * touchpadOffMac below.
 */
export function scrollsByPixels(
  event: { readonly deltaY: number; readonly wheelDeltaY?: number },
  ratio: number,
): boolean {
  const legacy = event.wheelDeltaY;
  const points = event.deltaY * ratio;
  return (
    legacy !== undefined && Math.abs(legacy + 3 * event.deltaY) <= 1 && Math.abs(points - Math.round(points)) < 0.001
  );
}

/** Chromium's page zoom steps. */
const ZOOMS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/**
 * Whether a pixel wheel off macOS comes from a touchpad. Chromium on Windows and Linux writes a touchpad's pixels into
 * the legacy `wheelDeltaY` as they are, cut to whole ones. A notch of a wheel is 120 there; in `deltaY` it is 100 px on
 * Windows, so the two differ. On Linux it is 120 px in both, each divided by the page's zoom, so an event of whole
 * notches at `zoom`, or at one of Chromium's steps when a side panel makes `zoom` wrong, is a wheel there. Firefox
 * gives a wheel in lines and a touchpad in pixels, with a `wheelDeltaY` of -3 × them.
 * A high-resolution wheel that sends a notch in pieces can look like a touchpad: on Linux mostly, on Windows when the
 * pieces are small. Its pixels are then counted too.
 */
export function touchpadOffMac(
  event: { readonly deltaY: number; readonly wheelDeltaY?: number },
  zoom: number,
  windows: boolean,
): boolean {
  const legacy = event.wheelDeltaY;
  if (legacy === undefined || legacy * event.deltaY > 0) return false;
  const pixels = Math.abs(event.deltaY);
  if (Math.abs(Math.abs(legacy) - 3 * pixels) <= 1) return true;
  const cut = pixels - Math.abs(legacy);
  const isNotches = (at: number, within: number): boolean => {
    const notches = (pixels * at) / 120;
    return Math.round(notches) >= 1 && Math.abs(notches - Math.round(notches)) < within;
  };
  const isWheel = !windows && (isNotches(zoom, 0.005) || ZOOMS.some((at) => isNotches(at, 0.0005)));
  return cut > -0.001 && cut < 1.001 && !isWheel;
}
