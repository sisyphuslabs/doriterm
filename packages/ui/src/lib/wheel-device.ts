/**
 * Whether a wheel comes from a device that scrolls by pixels, a trackpad or a Magic Mouse, with its momentum. On macOS,
 * Chromium derives the legacy `wheelDeltaY` of such a wheel from its pixels: ticks of 40 px × 120 / devicePixelRatio,
 * truncated, so -3 × `deltaY` to within one, and its `deltaY` is whole points. A notched wheel's counts its notches
 * apart from its accelerated `deltaY`, which a quick spin can bring within one of that too, but its `deltaY` is the
 * system's fractional line count × 40 and not whole points. Other platforms' Chromium and Firefox give no such sign,
 * and their trackpads count as notched.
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
