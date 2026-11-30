import type { ViewerState, ViewerZoom } from "@doriface/protocol/panels";

export type Rotation = NonNullable<ViewerState["rotate"]>;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** The stops Zoom In and Zoom Out walk, as Preview and Quick Look do. */
const STEPS: readonly number[] = [MIN_ZOOM, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, MAX_ZOOM];

export const clampZoom = (factor: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, factor));

export type Size = { readonly width: number; readonly height: number };

/** The factor that fits content of `size` in `box` without upscaling past 100 %. */
export function fitFactor(size: Size, box: Size, rotation: Rotation): number {
  const turned = rotation === 90 || rotation === 270;
  const width = turned ? size.height : size.width;
  const height = turned ? size.width : size.height;
  if (width <= 0 || height <= 0 || box.width <= 0 || box.height <= 0) return 1;
  return Math.min(1, box.width / width, box.height / height);
}

/** The factor a stored zoom draws at, given what "fit" means right now. */
export function effectiveFactor(zoom: ViewerZoom, fit: number): number {
  if (zoom === "fit") return fit;
  if (zoom === "actual") return 1;
  return clampZoom(zoom);
}

/** The next stop in `direction` from the factor shown now. */
export function stepZoom(current: number, direction: 1 | -1): number {
  const next =
    direction === 1
      ? STEPS.find((step) => step > current + 1e-6)
      : STEPS.findLast((step) => step < current - 1e-6);
  return next ?? (direction === 1 ? MAX_ZOOM : MIN_ZOOM);
}

export const percent = (factor: number): string => `${Math.round(factor * 100)}%`;

/** A quarter turn clockwise (1) or counter-clockwise (-1). */
export const rotate = (rotation: Rotation, by: 1 | -1): Rotation => {
  const turns = (((rotation / 90 + by) % 4) + 4) % 4;
  return turns === 0 ? 0 : turns === 1 ? 90 : turns === 2 ? 180 : 270;
};
