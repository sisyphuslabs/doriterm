/** A browser pane's page zoom (#3272): `props.zoom` on a `doriterm.browser` block, Chromium's page-zoom bounds. */
export const BROWSER_ZOOM = { min: 0.25, max: 5 } as const;

/** The zoom factor a value names, or null when it names none (absent, not a number, out of bounds): 100% then. */
export function readBrowserZoom(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= BROWSER_ZOOM.min && value <= BROWSER_ZOOM.max
    ? value
    : null;
}
