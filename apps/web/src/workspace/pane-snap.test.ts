import { expect, test } from "bun:test";
import type { Node } from "@doriface/protocol/layout";
import { arrange } from "../layout/rects.ts";
import { linePosition } from "./line-position.ts";
import { snapTo, stopsOf } from "./pane-snap.ts";

const block = (id: string, weight: number): Node => ({ id, type: "block", size: { weight } });
const split = (id: string, type: "row" | "column", children: readonly Node[], weight = 1): Node => ({
  id,
  type,
  size: { weight },
  children,
});

/** A box whose rows share 1000 px once the 8 px gap of a two-pane row is taken off. */
const BOX = { x: 0, y: 0, width: 1008, height: 808 } as const;

/** Where a drag of the line after child `index` of `container` by `px` ends, in px. */
function dragged(root: Node, container: string, px: number, index = 0): number {
  const arrangement = arrange(root, BOX, 8);
  const line = arrangement.dividers.find((each) => each.container === container && each.index === index);
  if (line === undefined) throw new Error("no line");
  const stops = stopsOf(root, arrangement, line, linePosition(root, container, index));
  return Math.round(snapTo(stops, px / stops.length) * stops.length);
}

test("a line lands on the half and the thirds of its row from a few pixels away, and moves freely elsewhere", () => {
  const root = split("r", "row", [block("a", 0.6), block("b", 0.4)]);
  expect(dragged(root, "r", -96)).toBe(-100);
  expect(dragged(root, "r", 63)).toBe(67);
  expect(dragged(root, "r", -90)).toBe(-90);
});

test("the lines of a 2x2 grid land level with each other at any size", () => {
  const row = (id: string, left: number): Node =>
    split(id, "row", [block(`${id}-l`, left), block(`${id}-r`, 1 - left)]);
  const root = split("grid", "column", [row("top", 0.42), row("low", 0.58)]);
  expect(dragged(root, "low", -157)).toBe(-160);
  expect(dragged(root, "top", 164)).toBe(160);
});

test("a line of three panes lands halfway between its neighbours", () => {
  const root = split("r", "row", [block("a", 0.2), block("b", 0.24), block("c", 0.56)]);
  // Halfway between a's start and c's: 22 % of the 992 px the three share.
  expect(dragged(root, "r", 17)).toBe(20);
});

test("a line inside the panes a drag sizes is no stop: it moves along", () => {
  const inner = split("in", "row", [block("b", 0.1), block("c", 0.9)], 0.55);
  const root = split("r", "row", [block("a", 0.45), split("col", "column", [inner, block("d", 1)], 0.55)]);
  const at = arrange(root, BOX, 8).dividers;
  const inside = at.find((each) => each.container === "in");
  const own = at.find((each) => each.container === "r");
  const apart = Math.round((inside?.rect.x ?? 0) - (own?.rect.x ?? 0));
  // Neither the half (+50) nor a third is near it.
  expect(dragged(root, "r", apart - 2)).toBe(apart - 2);
});
