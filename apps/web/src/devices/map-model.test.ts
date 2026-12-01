import { describe, expect, test } from "bun:test";
import type { MachineRow } from "./devices-model.ts";
import { legendTones, machineTone, matches, MAX_MOVING, movingIds, type MapItem } from "./map-model.ts";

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
  }));
  const moving = movingIds(items);
  expect(moving.size).toBe(MAX_MOVING);
  for (const id of moving) expect(items.find((item) => item.id === id)?.tone).not.toBe("unreachable");
});

test("the legend lists only the tones on the map, in a fixed order", () => {
  expect(
    legendTones([
      { id: "a", name: "", tone: "unreachable" },
      { id: "b", name: "", tone: "in-use" },
    ]),
  ).toEqual(["in-use", "unreachable"]);
});

test("find matches every word of the query, case aside", () => {
  expect(matches("Build Box West", "box we")).toBe(true);
  expect(matches("build-box", "studio")).toBe(false);
  expect(matches("anything", "  ")).toBe(true);
});
