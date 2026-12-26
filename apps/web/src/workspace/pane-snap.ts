import type { Node } from "@doriface/protocol/layout";
import type { Arrangement, Divider } from "../layout/rects.ts";
import type { LinePosition } from "./line-position.ts";
import { nodeAt, pathTo } from "@doriface/protocol/layout";

/** How near a dragged line comes to a stop before it lands on it, px. */
const SNAP_PX = 6;
/** Where a line stops along its whole row or column, in percent. */
const SHARES = [100 / 3, 50, 200 / 3] as const;

/** The stops of one line, each as the `resizeAt` delta that takes it there from where it rests. */
export interface Stops {
  readonly deltas: readonly number[];
  /** The length the row's or column's shares divide, px: its box less the gaps between its panes. */
  readonly length: number;
}

const middle = ({ axis, rect }: Divider): number =>
  axis === "row" ? rect.x + rect.width / 2 : rect.y + rect.height / 2;

/**
 * Where `line` can land: level with another line of its axis in the tab, halfway between its two sides' outer edges, and
 * at a third or half of its row or column. Lines inside its own row or column move with it, so they are no stops.
 * `root`, `arrangement` and `position` are the tab as it rests, before the drag.
 */
export function stopsOf(root: Node, arrangement: Arrangement, line: Divider, position: LinePosition): Stops {
  const { containers, dividers } = arrangement;
  const box = containers.get(line.container);
  const own = dividers.find((each) => each.container === line.container && each.index === line.index);
  const path = pathTo(root, line.container);
  const container = path === null ? null : nodeAt(root, path);
  if (box === undefined || own === undefined || container === null) return { deltas: [], length: 0 };
  const gaps = dividers
    .filter((each) => each.container === line.container)
    .reduce((sum, { axis, rect }) => sum + (axis === "row" ? rect.width : rect.height), 0);
  const length = (own.axis === "row" ? box.width : box.height) - gaps;
  if (length <= 0) return { deltas: [], length: 0 };
  const level = dividers
    .filter((each) => each.axis === own.axis && pathTo(container, each.container) === null)
    .map((each) => position.now + (100 * (middle(each) - middle(own))) / length);
  const even = position.now + (position.after - position.before) / 2;
  const deltas = [...level, even, ...SHARES]
    .filter((at) => at >= position.min && at <= position.max)
    .map((at) => (at - position.now) / 100);
  return { deltas, length };
}

/** A drag's `delta`, or the nearest stop within SNAP_PX of it; the first of two equally near. */
export function snapTo({ deltas, length }: Stops, delta: number): number {
  let nearest = delta;
  let reach = SNAP_PX;
  for (const stop of deltas) {
    const away = Math.abs(stop - delta) * length;
    if (away < reach) [nearest, reach] = [stop, away];
  }
  return nearest;
}
