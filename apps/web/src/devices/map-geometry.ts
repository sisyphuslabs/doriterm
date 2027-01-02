import type { Box } from "./map-labels.ts";
import { WIDE, COMPACT } from "./map-metrics.ts";

export type MapMode = "wide" | "compact";

/** Below this map width the orbit is drawn compact: smaller nodes, labels under them. */
export const COMPACT_BELOW = 640;

export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

/** The gap kept round this device, its label, this machine's node and its badge: an orbit node's own (`taken`). */
export const HUB_GAP = 4;

/** Where a node's terminal-count badge is drawn: on its upper-right edge (devices-map.css `.dmap-count`). */
export function countBadgeBox(node: MapPoint & { readonly r: number }, mode: MapMode): Box {
  const m = mode === "wide" ? WIDE : COMPACT;
  return { x: node.x + node.r + 6 - m.badgeW, y: node.y - node.r - 5, w: m.badgeW, h: m.badgeH };
}

export const grown = (box: Box, by: number): Box => ({
  x: box.x - by,
  y: box.y - by,
  w: box.w + by * 2,
  h: box.h + by * 2,
});

/** How far a circle's edge is from a box; negative when they overlap. */
export const circleToBox = (c: MapPoint & { readonly r: number }, box: Box) =>
  Math.hypot(c.x - clamp(c.x, box.x, box.x + box.w), c.y - clamp(c.y, box.y, box.y + box.h)) - c.r;

/** How far along the ray from `from` along (ux, uy) it leaves `box`; 0 when it never enters it. */
export function exitAlong(from: MapPoint, ux: number, uy: number, box: Box): number {
  let enter = -Infinity;
  let exit = Infinity;
  for (const [origin, u, low, high] of [
    [from.x, ux, box.x, box.x + box.w],
    [from.y, uy, box.y, box.y + box.h],
  ] as const) {
    if (Math.abs(u) < 1e-9) {
      if (origin < low || origin > high) return 0;
    } else {
      const a = (low - origin) / u;
      const b = (high - origin) / u;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    }
  }
  return enter < exit && exit > 0 ? exit : 0;
}

/**
 * Where this machine docks: in the gap between two orbit links nearest straight below this device, never above it where
 * "This device" is. With one node (straight below) there is no gap below, so it docks to the lower left.
 */
export function dockAngle(count: number, step: number): number {
  if (count === 0) return Math.PI / 2;
  if (count === 1) return (Math.PI * 5) / 6;
  return -Math.PI / 2 + Math.ceil(count / 2) * step;
}

export const r1 = (value: number) => Math.round(value * 10) / 10;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const pt = (x: number, y: number) => `${r1(x)} ${r1(y)}`;

/** The unit vector from `from` towards `node`. */
export const toward = (from: MapPoint, node: MapPoint) => {
  const dx = node.x - from.x;
  const dy = node.y - from.y;
  const length = Math.hypot(dx, dy);
  return { ux: dx / length, uy: dy / length };
};

export const nodeBox = (node: MapPoint & { readonly r: number }): Box =>
  grown({ x: node.x - node.r, y: node.y - node.r, w: node.r * 2, h: node.r * 2 }, 3);
