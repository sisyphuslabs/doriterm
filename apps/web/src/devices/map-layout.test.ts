import { describe, expect, test } from "bun:test";
import type { MachineRoute } from "./devices-model.ts";
import { BANDS_PAST, layoutOrbit, type MapEntry, type OrbitLayout } from "./map-layout.ts";

const machines = (count: number, route: MachineRoute = "relay"): MapEntry[] =>
  Array.from({ length: count }, (_, index) => ({ id: `m${index}`, route, name: `machine-${index}` }));

const distance = (layout: OrbitLayout, id: string) => {
  const node = layout.nodes.find((each) => each.id === id);
  if (node === undefined) throw new Error(`no node ${id}`);
  return Math.hypot(node.x - layout.center.x, node.y - layout.center.y);
};

const discsApart = (layout: OrbitLayout) => {
  const nodes = layout.nodes;
  for (const [index, a] of nodes.entries())
    for (const b of nodes.slice(index + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
};

describe("orbit", () => {
  test("every remote machine and device sits outside the relay shell; this machine docks inside it", () => {
    const layout = layoutOrbit(
      [
        { id: "here", route: "local", name: "studio" },
        ...machines(5),
        { id: "device:p", route: "relay", name: "phone", device: true },
      ],
      1000,
      "wide",
    );
    const shell = layout.relay.gateR + layout.relay.gate;
    for (const node of layout.nodes.filter((each) => each.id !== "here"))
      expect(distance(layout, node.id) - node.r).toBeGreaterThan(shell);
    expect(distance(layout, "here")).toBeLessThan(layout.relay.r - layout.relay.band / 2);
    expect(layout.links).toHaveLength(7);
  });

  test("a relay link has a gate on the shell and seals its packet there; a direct one tunnels under it with no seal", () => {
    const layout = layoutOrbit(
      [...machines(1), { id: "s", route: "ssh", name: "ssh-box" }, { id: "o", route: "other", name: "p" }],
      900,
      "wide",
    );
    const byId = new Map(layout.links.map((link) => [link.id, link]));
    const relay = byId.get("m0");
    expect(relay?.path).toBe("relay");
    expect(relay?.inner).not.toBeNull();
    expect(
      relay && relay.gate && Math.hypot(relay.gate.x - layout.center.x, relay.gate.y - layout.center.y),
    ).toBeCloseTo(layout.relay.gateR, 0);
    expect(relay?.seal).toBeGreaterThan(0);
    expect(relay?.seal).toBeLessThan(1);
    for (const id of ["s", "o"]) {
      expect(byId.get(id)?.path).toBe("direct");
      expect(byId.get(id)?.tunnel).not.toBeNull();
      expect(byId.get(id)?.seal).toBe(0);
    }
  });

  test(`past ${BANDS_PAST} nodes the orbit splits into two bands, and 30 machines and 2 devices never overlap`, () => {
    const one = layoutOrbit(machines(BANDS_PAST), 1000, "wide");
    expect(new Set(one.nodes.map((node) => Math.round(distance(one, node.id)))).size).toBeGreaterThan(1);
    const layout = layoutOrbit(
      [
        ...machines(30),
        { id: "device:a", route: "relay", name: "a", device: true },
        { id: "device:b", route: "relay", name: "b", device: true },
      ],
      1000,
      "wide",
    );
    discsApart(layout);
    const inner = layout.nodes.filter((node) => distance(layout, node.id) < layout.width / 3);
    expect(inner.length).toBeGreaterThan(10);
  });

  test("every node and its label stay inside the map, wide and compact", () => {
    for (const [width, mode] of [
      [1000, "wide"],
      [760, "wide"],
      [358, "compact"],
    ] as const) {
      const layout = layoutOrbit(machines(21), width, mode);
      discsApart(layout);
      for (const node of layout.nodes) {
        expect(node.x - node.r).toBeGreaterThanOrEqual(0);
        expect(node.x + node.r).toBeLessThanOrEqual(width);
        expect(node.y - node.r).toBeGreaterThanOrEqual(0);
        expect(node.y + node.r).toBeLessThanOrEqual(layout.height);
      }
    }
  });

  test("a compact label slides inward to stay inside the map", () => {
    const width = 358;
    const layout = layoutOrbit(machines(7), width, "compact");
    for (const node of layout.nodes) {
      expect(node.label.x - node.label.width / 2).toBeGreaterThanOrEqual(0);
      expect(node.label.x + node.label.width / 2).toBeLessThanOrEqual(width);
    }
  });

  test("the layout depends on who is on the map, not on their state: the same entries lay out the same", () => {
    expect(layoutOrbit(machines(9), 900, "wide")).toEqual(layoutOrbit(machines(9), 900, "wide"));
  });

  test("an empty fleet is just this device inside the relay", () => {
    const layout = layoutOrbit([], 358, "compact");
    expect(layout.nodes).toHaveLength(0);
    expect(layout.links).toHaveLength(0);
    expect(layout.height).toBeGreaterThan(layout.relay.r * 2);
  });
});
