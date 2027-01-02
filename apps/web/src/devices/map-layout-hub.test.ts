import { describe, expect, test } from "bun:test";
import { countBadgeBox, type MapMode } from "./map-geometry.ts";
import { layoutOrbit, type MapEntry, type MapLabel, type OrbitLayout } from "./map-layout.ts";
import type { Box } from "./map-labels.ts";

/** The gap an orbit node keeps round its disc from every label (map-layout.ts `taken`). */
const GAP = 3;

const boxOf = (label: MapLabel): Box => ({
  x: label.anchor === "start" ? label.x : label.anchor === "end" ? label.x - label.width : label.x - label.width / 2,
  y: label.y,
  w: label.width,
  h: label.height,
});

const boxesMeet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** How far a circle's edge is from a box; negative when they overlap. */
const circleToBox = (c: { x: number; y: number; r: number }, box: Box) =>
  Math.hypot(c.x - Math.max(box.x, Math.min(c.x, box.x + box.w)), c.y - Math.max(box.y, Math.min(c.y, box.y + box.h))) -
  c.r;

/** Whether the segment a-b passes through the box (Liang-Barsky clip). */
const segmentMeets = (a: { x: number; y: number }, b: { x: number; y: number }, box: Box) => {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t0 < t1;
};

const ends = (d: string) => {
  const [x1, y1, x2, y2] = d.replace(/[ML]/g, " ").trim().split(/\s+/).map(Number);
  return [
    { x: x1 ?? 0, y: y1 ?? 0 },
    { x: x2 ?? 0, y: y2 ?? 0 },
  ] as const;
};

const fleet = (count: number, name: string): MapEntry[] => [
  { id: "here", route: "local", name },
  ...Array.from({ length: count }, (_, index): MapEntry => ({
    id: `m${index}`,
    route: "relay",
    name: `tokyo-${index}`,
  })),
];

const SHAPES: readonly (readonly [number, MapMode])[] = [
  [1280, "wide"],
  [951, "wide"],
  [760, "wide"],
  [600, "compact"],
  [358, "compact"],
];

function local(layout: OrbitLayout) {
  const node = layout.nodes.find((each) => each.id === "here");
  if (node === undefined) throw new Error("no local node");
  return node;
}

describe("this device's hub keeps clear of this machine's node, its count badge and every label (#3538)", () => {
  for (const [width, mode] of SHAPES)
    for (let count = 0; count <= 12; count += 1)
      for (const name of ["macbook", "a-much-longer-machine-name"])
        test(`${mode} ${width}px, ${count} machines, local named ${name}`, () => {
          const layout = layoutOrbit(fleet(count, name), width, mode);
          const hub = layout.center;
          const hubLabel = boxOf(layout.hubLabel);
          const node = local(layout);
          const badge = countBadgeBox(node, mode);
          const label = boxOf(node.label);

          expect(Math.hypot(node.x - hub.x, node.y - hub.y) - node.r - hub.r).toBeGreaterThanOrEqual(GAP);
          expect(circleToBox(hub, badge)).toBeGreaterThanOrEqual(GAP);
          expect(circleToBox(hub, label)).toBeGreaterThanOrEqual(GAP);
          expect(circleToBox(hub, hubLabel)).toBeGreaterThan(0);
          expect(circleToBox(node, hubLabel)).toBeGreaterThanOrEqual(GAP);
          expect(boxesMeet(badge, hubLabel)).toBe(false);
          expect(boxesMeet(label, hubLabel)).toBe(false);
          expect(boxesMeet(label, badge)).toBe(false);
          expect(circleToBox(node, label)).toBeGreaterThan(0);
          for (const link of layout.links) {
            const [a, b] = ends(link.d);
            expect(segmentMeets(a, b, hubLabel)).toBe(false);
          }
        });
});
