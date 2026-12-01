import type { MachineRoute } from "./devices-model.ts";
import { placeLabel, type Box } from "./map-labels.ts";

/**
 * Where the Devices map draws each node and link (#3329): one orbit, after GOAT's Fleet graph (github.com/goat-si/goat,
 * MIT). This device sits at the centre with this machine docked beside it; every other machine and paired device sits
 * on an ellipse around it, in two staggered bands past BANDS_PAST nodes. A link through the Encrypted Relay carries a
 * lock mark just short of its node; a direct link (ssh, a provider's own command) has none.
 *
 * A pure function of who is on the map, how each is reached and the width, never of state, so a machine going away and
 * back restyles its link without laying the map out again.
 */
export type MapMode = "wide" | "compact";

/** Below this map width the orbit is drawn compact: smaller nodes, labels under them. */
export const COMPACT_BELOW = 640;

export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

export type LabelAnchor = "start" | "middle" | "end";

/** A label's anchor point (the top of its block) and which way its text runs from it. */
export interface MapLabel extends MapPoint {
  readonly anchor: LabelAnchor;
  readonly width: number;
}

export interface OrbitNode extends MapPoint {
  readonly id: string;
  readonly r: number;
  /** Its direction from the centre, radians; satellites fan out on its far side. */
  readonly angle: number;
  readonly label: MapLabel;
}

/** How a link reaches its node: through the relay (with a lock mark), directly, or this machine's own short link. */
export type LinkPath = "relay" | "direct" | "local";

export interface OrbitLink {
  readonly id: string;
  readonly path: LinkPath;
  /** The straight link from this device's edge to the node's edge. */
  readonly d: string;
  /** Where a relay link's lock mark sits, just short of its node; null for a direct link or this machine's own. */
  readonly lock: MapPoint | null;
}

export interface OrbitLayout {
  readonly mode: MapMode;
  readonly width: number;
  readonly height: number;
  readonly center: MapPoint & { readonly r: number };
  readonly nodes: readonly OrbitNode[];
  readonly links: readonly OrbitLink[];
}

export interface MapEntry {
  readonly id: string;
  readonly route: MachineRoute;
  readonly name: string;
  /** A paired phone or browser: on the orbit after the machines, reached through the relay. */
  readonly device?: boolean;
}

/** Past this many nodes the orbit splits into two staggered bands, as GOAT's does. */
export const BANDS_PAST = 14;
const MAX_RY = 230;
const MAX_RY_BANDED = 275;

interface Metrics {
  readonly node: number;
  readonly hub: number;
  readonly local: number;
  readonly lock: number;
  readonly labelH: number;
  readonly charW: number;
  readonly maxChars: number;
}

const WIDE: Metrics = { node: 19, hub: 28, local: 15, lock: 6, labelH: 30, charW: 7, maxChars: 22 };
const COMPACT: Metrics = { node: 13, hub: 20, local: 11, lock: 5, labelH: 13, charW: 5.6, maxChars: 10 };

const r1 = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const pt = (x: number, y: number) => `${r1(x)} ${r1(y)}`;

/** The unit vector from `from` towards `node`. */
const toward = (from: MapPoint, node: MapPoint) => {
  const dx = node.x - from.x;
  const dy = node.y - from.y;
  const length = Math.hypot(dx, dy);
  return { ux: dx / length, uy: dy / length };
};

/** The orbit order: direct machines, then relay machines (each keeping the sidebar's order), then paired devices. */
function ordered(entries: readonly MapEntry[]): MapEntry[] {
  const rank = (entry: MapEntry) => (entry.device === true ? 2 : entry.route === "relay" ? 1 : 0);
  return entries.filter((entry) => entry.route !== "local").toSorted((a, b) => rank(a) - rank(b));
}

/** A compact label sits under its node, slid sideways just enough to stay inside the map. */
function compactLabel(node: MapPoint & { readonly r: number }, labelWidth: number, width: number): MapLabel {
  const half = labelWidth / 2 + 2;
  return { x: r1(clamp(node.x, half, width - half)), y: r1(node.y + node.r + 3), anchor: "middle", width: labelWidth };
}

export function layoutOrbit(entries: readonly MapEntry[], width: number, mode: MapMode): OrbitLayout {
  const m = mode === "wide" ? WIDE : COMPACT;
  const orbit = ordered(entries);
  const local = entries.find((entry) => entry.route === "local");
  const count = orbit.length;
  const banded = count > (mode === "wide" ? BANDS_PAST : BANDS_PAST - 2);
  const side = mode === "wide" ? 130 : m.node + 16;
  // A wide orbit is held to a height that leaves the page's header and the legend on screen at 900 px, and to a 1.7:1
  // ellipse past that, so a wide card does not stretch it into a flat band.
  const maxRy = banded ? MAX_RY_BANDED : MAX_RY;
  const wideRx = clamp(width / 2 - side, 170, 440);
  const ry =
    mode === "wide"
      ? Math.min(wideRx * (banded ? 0.8 : 0.64), maxRy)
      : Math.max(110, width / 2 - side) * (banded ? 1.12 : 1);
  const rx = mode === "wide" ? Math.min(wideRx, ry * 1.7) : Math.max(110, width / 2 - side);
  // The clear space around this device: this machine docks in it and no label enters it.
  const clear = mode === "wide" ? clamp(Math.min(rx, ry) * 0.42, 74, 112) : clamp(rx * 0.36, 48, 72);
  const innerScale = mode === "wide" ? { x: 0.74, y: 0.72 } : { x: 0.68, y: 0.68 };
  const pad = m.node + (mode === "wide" ? 40 : 20);
  const height = Math.round(ry * 2 + pad * 2);
  const center = { x: r1(width / 2), y: r1(height / 2), r: m.hub };
  const bounds: Box = { x: 0, y: 0, w: width, h: height };

  const step = count === 0 ? 0 : (Math.PI * 2) / count;
  // The orbit turns by half a step so no node sits straight above the hub, where its label is.
  const start = -Math.PI / 2 + step / 2;
  const placed = orbit.map((entry, index) => {
    const angle = start + index * step;
    const inner = banded && index % 2 === 0;
    const ex = inner ? rx * innerScale.x : rx;
    const ey = inner ? ry * innerScale.y : ry;
    return { entry, angle, x: center.x + Math.cos(angle) * ex, y: center.y + Math.sin(angle) * ey, r: m.node };
  });
  const localAngle = Math.PI / 2 + (count > 0 ? step / 2 : 0);
  const localDist = (m.hub + clear) / 2 + 1;
  const localNode =
    local === undefined
      ? null
      : {
          entry: local,
          angle: localAngle,
          x: center.x + Math.cos(localAngle) * localDist,
          y: center.y + Math.sin(localAngle) * localDist,
          r: m.local,
        };

  // Everything a label must not cover: the space round this device and every node.
  const taken: Box[] = [
    { x: center.x - clear, y: center.y - clear, w: clear * 2, h: clear * 2 },
    ...placed.map((node) => ({ x: node.x - node.r - 3, y: node.y - node.r - 3, w: node.r * 2 + 6, h: node.r * 2 + 6 })),
  ];
  const widthOf = (name: string) => Math.ceil(Math.min(name.length, m.maxChars) * m.charW + 4);
  const nodes: OrbitNode[] = placed.map((node) => ({
    id: node.entry.id,
    x: r1(node.x),
    y: r1(node.y),
    r: node.r,
    angle: node.angle,
    label:
      mode === "wide"
        ? placeLabel(node, widthOf(node.entry.name), m, taken, bounds)
        : compactLabel(node, widthOf(node.entry.name), width),
  }));
  if (localNode !== null)
    nodes.push({
      id: localNode.entry.id,
      x: r1(localNode.x),
      y: r1(localNode.y),
      r: localNode.r,
      angle: localNode.angle,
      label: {
        x: r1(localNode.x + localNode.r + 5),
        y: r1(localNode.y - m.labelH / 2),
        anchor: "start",
        width: widthOf(localNode.entry.name),
      },
    });

  const links: OrbitLink[] = placed.map((node) => {
    const { ux, uy } = toward(center, node);
    const relay = node.entry.route === "relay" || node.entry.device === true;
    const short = node.r + 7 + m.lock;
    return {
      id: node.entry.id,
      path: relay ? "relay" : "direct",
      d: `M${pt(center.x + ux * (m.hub + 4), center.y + uy * (m.hub + 4))} L${pt(node.x - ux * (node.r + 3), node.y - uy * (node.r + 3))}`,
      lock: relay ? { x: r1(node.x - ux * short), y: r1(node.y - uy * short) } : null,
    };
  });
  if (localNode !== null) {
    const { ux, uy } = toward(center, localNode);
    links.push({
      id: localNode.entry.id,
      path: "local",
      d: `M${pt(center.x + ux * (m.hub + 2), center.y + uy * (m.hub + 2))} L${pt(localNode.x - ux * (localNode.r + 2), localNode.y - uy * (localNode.r + 2))}`,
      lock: null,
    });
  }

  return {
    mode,
    width,
    height,
    center,
    nodes,
    links,
  };
}
