import { describe, expect, test } from "bun:test";
import type { MachineRoute } from "./devices-model.ts";
import { CARD, layoutMap, type MapBox } from "./map-layout.ts";

const machines = (count: number, route: MachineRoute = "relay") =>
  Array.from({ length: count }, (_, index) => ({ id: `m${index}`, route }));

const overlaps = (a: MapBox, b: MapBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const noOverlap = (boxes: readonly MapBox[]) => {
  for (const [index, a] of boxes.entries()) for (const b of boxes.slice(index + 1)) expect(overlaps(a, b)).toBe(false);
};

describe("wide map", () => {
  test("groups machines by route in a fixed order, keeping the sidebar order inside a group", () => {
    const layout = layoutMap(
      [
        { id: "a", route: "relay" },
        { id: "here", route: "local" },
        { id: "b", route: "ssh" },
        { id: "c", route: "relay" },
      ],
      [],
      1200,
      "wide",
    );
    expect(layout.nodes.map((node) => node.id)).toEqual(["here", "b", "a", "c"]);
    expect(layout.headings.map((heading) => heading.label)).toEqual(["This machine", "Direct (ssh)", "Via relay"]);
  });

  test("puts paired devices left of this device and machines right of it, every link starting or ending at it", () => {
    const layout = layoutMap(machines(3), ["device:p"], 1200, "wide");
    const phone = layout.nodes.find((node) => node.id === "device:p");
    const machine = layout.nodes.find((node) => node.id === "m0");
    expect(phone && phone.x + phone.w).toBeLessThan(layout.self.x);
    expect(machine?.x).toBeGreaterThan(layout.self.x + layout.self.w);
    expect(layout.links).toHaveLength(4);
  });

  test("30 machines and 5 devices: no two cards or the hub overlap, and every card stays inside the map", () => {
    const devices = Array.from({ length: 5 }, (_, index) => `device:${index}`);
    const layout = layoutMap(
      Array.from({ length: 30 }, (_, index) => ({
        id: `n${index}`,
        route: index < 20 ? ("relay" as const) : ("ssh" as const),
      })),
      devices,
      1100,
      "wide",
    );
    noOverlap([layout.self, ...layout.nodes]);
    for (const node of layout.nodes) {
      expect(node.x + node.w).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.h).toBeLessThanOrEqual(layout.height);
    }
  });

  test("route pills sit one per row, so they never collide", () => {
    const layout = layoutMap(machines(30), [], 1200, "wide");
    const ys = layout.links.flatMap((link) => (link.pill === null ? [] : [link.pill.y]));
    expect(ys).toHaveLength(30);
    expect(new Set(ys).size).toBe(30);
  });

  test("a narrow container gets a wider map that scrolls rather than squeezed columns", () => {
    const layout = layoutMap(machines(2), ["device:p"], 700, "wide");
    expect(layout.width).toBeGreaterThan(700);
  });
});

describe("tall map", () => {
  test("this device on top, every node below it on one rail, fitting the width", () => {
    const layout = layoutMap(machines(30), ["device:p"], 390, "tall");
    expect(layout.width).toBe(390);
    expect(layout.rail).not.toBeNull();
    noOverlap([layout.self, ...layout.nodes]);
    for (const node of layout.nodes) {
      expect(node.y).toBeGreaterThan(layout.self.y + layout.self.h);
      expect(node.x + node.w).toBeLessThanOrEqual(390);
      expect(node.h).toBe(CARD.h);
    }
    expect(layout.links.every((link) => link.pill === null)).toBe(true);
  });

  test("with nothing to show it is just this device, with no rail", () => {
    const layout = layoutMap([], [], 390, "tall");
    expect(layout.nodes).toEqual([]);
    expect(layout.rail).toBeNull();
  });
});
