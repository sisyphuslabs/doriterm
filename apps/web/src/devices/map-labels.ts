import type { LabelAnchor, MapLabel, MapPoint } from "./map-layout.ts";

/** What a label slot is measured in: the label block's height. */
export interface LabelMetrics {
  readonly labelH: number;
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const labelBox = (label: MapLabel, h: number): Box => ({
  x: label.anchor === "start" ? label.x : label.anchor === "end" ? label.x - label.width : label.x - label.width / 2,
  y: label.y,
  w: label.width,
  h,
});

/**
 * Label slots tried in turn, the first that hits nothing wins: beside the node away from the centre, below, above,
 * then beside it towards the centre. When every slot hits something the least covered one is kept.
 */
export function placeLabel(
  node: MapPoint & { readonly r: number; readonly angle: number },
  width: number,
  m: LabelMetrics,
  taken: Box[],
  bounds: Box,
): MapLabel {
  const outward: LabelAnchor = Math.cos(node.angle) >= 0 ? "start" : "end";
  const inward: LabelAnchor = outward === "start" ? "end" : "start";
  const side = (anchor: LabelAnchor): MapLabel => ({
    x: node.x + (anchor === "start" ? node.r + 7 : -(node.r + 7)),
    y: node.y - m.labelH / 2,
    anchor,
    width,
  });
  const below: MapLabel = { x: node.x, y: node.y + node.r + 5, anchor: "middle", width };
  const above: MapLabel = { x: node.x, y: node.y - node.r - 5 - m.labelH, anchor: "middle", width };
  const vertical = Math.abs(Math.sin(node.angle)) > 0.92;
  const slots = vertical
    ? [Math.sin(node.angle) > 0 ? below : above, side(outward), side(inward)]
    : [side(outward), below, above, side(inward)];
  let best = slots[0] ?? below;
  let bestCost = Infinity;
  for (const slot of slots) {
    const box = labelBox(slot, m.labelH);
    const outside = box.w * box.h - overlap(box, bounds) > 0 ? box.w * box.h - overlap(box, bounds) + 1 : 0;
    const cost = taken.reduce((sum, other) => sum + overlap(box, other), outside);
    if (cost < bestCost) {
      best = slot;
      bestCost = cost;
    }
    if (cost === 0) break;
  }
  taken.push(labelBox(best, m.labelH));
  return best;
}
