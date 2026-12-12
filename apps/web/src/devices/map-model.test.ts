import { describe, expect, test } from "bun:test";
import type { MachineRow } from "./devices-model.ts";
import {
  legendTones,
  machineTone,
  mapCounts,
  mapItems,
  matches,
  MAX_MOVING,
  movingIds,
  type MapItem,
} from "./map-model.ts";

const row = (state: MachineRow["state"], terminals?: number): MachineRow => ({
  id: "m",
  machine: "m",
  name: "m",
  local: false,
  state,
  subline: "",
  detail: "",
  action: "open",
  space: undefined,
  route: "relay",
  terminals,
  load: undefined,
  problem: undefined,
  member: undefined,
});

describe("machineTone", () => {
  test("a connected machine with live terminals is in use; without, it stands by", () => {
    expect(machineTone(row("connected", 2))).toBe("in-use");
    expect(machineTone(row("connected", 0))).toBe("standby");
    expect(machineTone(row("connected"))).toBe("standby");
  });

  test("every other state has its own tone", () => {
    expect(machineTone(row("connecting"))).toBe("connecting");
    expect(machineTone(row("needs_login"))).toBe("login");
    expect(machineTone(row("unreachable"))).toBe("unreachable");
  });
});

test("only in-use and connecting links move, and at most MAX_MOVING of them", () => {
  const items: MapItem[] = Array.from({ length: 40 }, (_, index) => ({
    id: `m${index}`,
    name: "",
    tone: index % 2 === 0 ? "in-use" : index % 3 === 0 ? "connecting" : "unreachable",
    path: "relay",
    terminals: 0,
  }));
  const moving = movingIds(items);
  expect(moving.size).toBe(MAX_MOVING);
  for (const id of moving) expect(items.find((item) => item.id === id)?.tone).not.toBe("unreachable");
});

test("the legend lists only the tones on the map, in a fixed order", () => {
  expect(
    legendTones([
      { id: "a", name: "", tone: "unreachable", path: "relay", terminals: 0 },
      { id: "b", name: "", tone: "in-use", path: "relay", terminals: 0 },
    ]),
  ).toEqual(["in-use", "unreachable"]);
});

test("the strip counts live relay links as sealed, every non-relay remote link as direct, and live terminals", () => {
  const items = mapItems(
    [
      { ...row("connected", 3), id: "relay-live" },
      { ...row("unreachable", 4), id: "relay-away" },
      { ...row("connected", 1), id: "ssh", route: "ssh" },
      { ...row("connected", 2), id: "here", route: "local", local: true },
    ],
    [{ id: "p", name: "phone", subline: "", detail: "", state: "online", browser: false }],
  );
  expect(items.map((item) => item.path)).toEqual(["relay", "relay", "direct", "local", "relay"]);
  expect(mapCounts(items)).toEqual({ sealed: 2, direct: 1, terminals: 6 });
});

test("find matches every word of the query, case aside", () => {
  expect(matches("Build Box West", "box we")).toBe(true);
  expect(matches("build-box", "studio")).toBe(false);
  expect(matches("anything", "  ")).toBe(true);
});
