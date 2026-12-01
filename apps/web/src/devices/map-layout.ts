import { ROUTE_LABEL, type MachineRoute } from "./devices-model.ts";

/**
 * Where the Devices map draws each node and link: a pure function of who is on the map and how each machine is reached,
 * never of their state, so a machine going away and back restyles its link without laying the map out again (#3273).
 *
 * Wide: paired devices | this device | machines grouped by route, each link a curve that ends in a route pill beside its
 * machine, so pills never collide however many rows there are. Tall (phones): this device on top and every node on one
 * rail below it. Rows keep one pitch, so 30 machines make a taller map that scrolls, and nothing is folded away.
 */
export type MapMode = "wide" | "tall";

export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

export interface MapBox extends MapPoint {
  readonly w: number;
  readonly h: number;
}

export interface MapNode extends MapBox {
  readonly id: string;
}

export interface MapLink {
  readonly id: string;
  readonly d: string;
  /** The route pill's centre; null where the node says its route itself (tall) or has none. */
  readonly pill: MapPoint | null;
}

export interface MapHeading extends MapPoint {
  readonly label: string;
}

export interface MapLayout {
  readonly mode: MapMode;
  readonly width: number;
  readonly height: number;
  readonly self: MapBox;
  readonly nodes: readonly MapNode[];
  readonly links: readonly MapLink[];
  readonly headings: readonly MapHeading[];
  /** The tall map's shared rail from this device down to its last branch; null when wide. */
  readonly rail: string | null;
}

export interface MapMachine {
  readonly id: string;
  readonly route: MachineRoute;
}

/** Below this container width the map stands up: one column, this device on top. */
export const TALL_BELOW = 640;
export const CARD = { w: 256, h: 52 } as const;
const SELF = { w: 176, h: 56 } as const;
const PITCH = 64;
const HEADING = 28;
const PAD = 24;
/** Room between columns for a curve and its pill; wider containers spread up to MAX_GAP. */
const MIN_GAP = 150;
const MAX_GAP = 300;
const PILL_INSET = 56;
const RAIL_INSET = 20;
const BRANCH = 44;

const GROUP_ORDER: readonly MachineRoute[] = ["local", "ssh", "relay", "other"];
const GROUP_LABEL: Readonly<Record<MachineRoute, string>> = {
  local: "This machine",
  ssh: "Direct (ssh)",
  relay: "Via relay",
  other: "Other",
};

const r = (value: number) => Math.round(value * 10) / 10;

/** Machines in route order, keeping the sidebar's order inside each group. */
function grouped(machines: readonly MapMachine[]): { readonly route: MachineRoute; readonly ids: string[] }[] {
  return GROUP_ORDER.map((route) => ({
    route,
    ids: machines.filter((machine) => machine.route === route).map((machine) => machine.id),
  })).filter((group) => group.ids.length > 0);
}

/** Stacks headed groups of cards down from `top` at `x`; `bottom` is the lowest card's bottom edge (`top` when empty). */
function stack(
  groups: readonly { readonly label: string; readonly ids: readonly string[] }[],
  x: number,
  w: number,
  top = PAD,
) {
  const nodes: MapNode[] = [];
  const headings: MapHeading[] = [];
  let y = top;
  let bottom = top;
  for (const group of groups) {
    headings.push({ label: group.label, x, y: y + 16 });
    y += HEADING;
    for (const id of group.ids) {
      nodes.push({ id, x, y, w, h: CARD.h });
      bottom = y + CARD.h;
      y += PITCH;
    }
    y += PITCH - CARD.h;
  }
  return { nodes, headings, bottom };
}

function wide(machines: readonly MapMachine[], devices: readonly string[], width: number): MapLayout {
  const groups = grouped(machines);
  const hasDevices = devices.length > 0;
  const columns = hasDevices ? 3 : 2;
  const fixed = PAD * 2 + SELF.w + CARD.w * (columns - 1);
  const gap = Math.min(MAX_GAP, Math.max(MIN_GAP, (width - fixed) / (columns - 1)));
  const content = Math.ceil(fixed + gap * (columns - 1));
  const mapWidth = Math.max(width, content);
  // A container wider than the map's content centres it, as the reference does.
  const left = PAD + Math.floor((mapWidth - content) / 2);
  const selfX = hasDevices ? left + CARD.w + gap : left;
  const rightX = selfX + SELF.w + gap;
  const right = stack(
    groups.map((group) => ({ label: GROUP_LABEL[group.route], ids: group.ids })),
    rightX,
    CARD.w,
  );
  const paired = stack(hasDevices ? [{ label: "Paired devices", ids: devices }] : [], left, CARD.w);
  const height = Math.max(right.bottom, paired.bottom, SELF.h + PAD * 2) + PAD;
  const self = { x: selfX, y: r(height / 2 - SELF.h / 2), w: SELF.w, h: SELF.h };
  const sy = self.y + SELF.h / 2;
  const routeOf = new Map(machines.map((machine) => [machine.id, machine.route]));
  const links: MapLink[] = right.nodes.map((node) => {
    const cy = node.y + CARD.h / 2;
    const sx = selfX + SELF.w;
    const px = rightX - PILL_INSET;
    const mx = r((sx + px) / 2);
    const labelled = ROUTE_LABEL[routeOf.get(node.id) ?? "other"] !== "";
    return {
      id: node.id,
      d: `M${sx} ${sy} C${mx} ${sy} ${mx} ${cy} ${px} ${cy} L${rightX} ${cy}`,
      pill: labelled ? { x: px, y: cy } : null,
    };
  });
  for (const node of paired.nodes) {
    const cy = node.y + CARD.h / 2;
    const sx = left + CARD.w;
    const mx = r((sx + selfX) / 2);
    links.push({ id: node.id, d: `M${sx} ${cy} C${mx} ${cy} ${mx} ${sy} ${selfX} ${sy}`, pill: null });
  }
  return {
    mode: "wide",
    width: mapWidth,
    height,
    self,
    nodes: [...right.nodes, ...paired.nodes],
    links,
    headings: [...right.headings, ...paired.headings],
    rail: null,
  };
}

function tall(machines: readonly MapMachine[], devices: readonly string[], width: number): MapLayout {
  const self = { x: PAD, y: PAD, w: width - PAD * 2, h: SELF.h };
  const railX = PAD + RAIL_INSET;
  const cardX = PAD + BRANCH;
  const groups = [
    ...grouped(machines).map((group) => ({ label: GROUP_LABEL[group.route], ids: group.ids })),
    ...(devices.length > 0 ? [{ label: "Paired devices", ids: devices }] : []),
  ];
  const top = self.y + SELF.h;
  const { nodes, headings } = stack(groups, cardX, width - cardX - PAD, top + PAD);
  const links = nodes.map((node) => {
    const cy = node.y + CARD.h / 2;
    return { id: node.id, d: `M${railX} ${cy - 14} Q${railX} ${cy} ${railX + 14} ${cy} L${cardX} ${cy}`, pill: null };
  });
  const last = nodes.at(-1);
  return {
    mode: "tall",
    width,
    height: (last === undefined ? top : last.y + CARD.h) + PAD,
    self,
    nodes,
    links,
    headings,
    rail: last === undefined ? null : `M${railX} ${top} L${railX} ${last.y + CARD.h / 2 - 14}`,
  };
}

export function layoutMap(
  machines: readonly MapMachine[],
  devices: readonly string[],
  width: number,
  mode: MapMode,
): MapLayout {
  return mode === "wide" ? wide(machines, devices, width) : tall(machines, devices, width);
}
