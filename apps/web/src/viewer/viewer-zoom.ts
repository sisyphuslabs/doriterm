/** How a viewer scales its content (design, screen 5; `dt.viewer.setZoom(pane, factor | "fit" | "actual")`). */
export type Zoom = { readonly mode: "fit" } | { readonly mode: "factor"; readonly factor: number };

export const FIT: Zoom = { mode: "fit" };

/** The stops Zoom In and Zoom Out walk, as Preview and Quick Look do. */
const STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8] as const;
export const MIN_ZOOM = STEPS[0];
export const MAX_ZOOM = STEPS[STEPS.length - 1];

export const clampZoom = (factor: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, factor));

export type Size = { readonly width: number; readonly height: number };

/** The factor that fits content of `size` in `box` without upscaling past 100 %. */
export function fitFactor(size: Size, box: Size, quarterTurns: number): number {
  const turned = quarterTurns % 2 === 1;
  const width = turned ? size.height : size.width;
  const height = turned ? size.width : size.height;
  if (width <= 0 || height <= 0 || box.width <= 0 || box.height <= 0) return 1;
  return Math.min(1, box.width / width, box.height / height);
}

/** The factor a zoom draws at, given what "fit" means right now. */
export const effectiveFactor = (zoom: Zoom, fit: number): number => (zoom.mode === "fit" ? fit : zoom.factor);

/** The next stop in `direction` from the factor shown now. */
export function stepZoom(current: number, direction: 1 | -1): Zoom {
  const next =
    direction === 1 ? STEPS.find((step) => step > current + 1e-6) : [...STEPS].reverse().find((step) => step < current - 1e-6);
  return { mode: "factor", factor: next ?? (direction === 1 ? MAX_ZOOM : MIN_ZOOM) };
}

/** A pinch or Ctrl-wheel gesture scales the shown factor continuously. */
export const scaleZoom = (current: number, scale: number): Zoom => ({ mode: "factor", factor: clampZoom(current * scale) });

export const percent = (factor: number): string => `${Math.round(factor * 100)}%`;

/** Quarter turns clockwise, 0-3. */
export const rotate = (quarterTurns: number, by: 1 | -1): number => (((quarterTurns + by) % 4) + 4) % 4;
