import type { DesktopPlatform } from "../shared/bridge.ts";

/** Chromium's feature that lets an idle 2D canvas give back the spare resources it keeps after drawing stops. */
export const CANVAS_RECLAIM_FEATURE = "Canvas2DReclaimUnusedResources";

/**
 * The feature to enable at launch, or undefined to add none. On macOS the terminal canvases keep spare IOSurfaces after
 * output stops, so the app turns the feature on there. A launcher that passed its own `--enable-features` or
 * `--disable-features` list (`explicitFeatures`) keeps exactly that list: appending would change what it asked for.
 */
export function idleCanvasFeature(platform: DesktopPlatform, explicitFeatures: boolean): string | undefined {
  return platform === "darwin" && !explicitFeatures ? CANVAS_RECLAIM_FEATURE : undefined;
}
