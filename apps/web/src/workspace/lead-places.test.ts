import type { Terminal } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import type { ListedSpace } from "../layout/listed-space.ts";
import { leadMachines, leadPlaces } from "./lead-places.ts";

const lead = (address: string, fields: Partial<Terminal> = {}): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work/store",
  labels: { "dori.role": "lead", "herdr.name": "orders" },
  screen: "exact",
  state: "live",
  ...fields,
});

const listed = (name: string, address: string): ListedSpace => ({
  id: name,
  name,
  tabs: 1,
  addresses: [address],
  tabPanes: [[address]],
  tabNames: [""],
  tabPins: [false],
  dir: "",
});

describe("leadPlaces", () => {
  test("names the space the lists show it in, and this machine for a bare address", () => {
    expect(leadPlaces([lead("t1")], [listed("shop", "t1")], "studio", null)).toEqual([
      { address: "t1", name: "orders", space: "shop", machine: "studio", offline: false },
    ]);
  });

  test("a lead in no listed space is placed by its own space label, else its folder", () => {
    const labelled = lead("t1", { labels: { "dori.role": "lead", space: "infra" } });
    const places = leadPlaces([labelled, lead("t2")], [], "studio", null);
    expect(places.map((place) => place.space)).toEqual(["infra", "store"]);
  });

  test("an unreachable machine's lead stays, as offline, where it was last seen", () => {
    const away = { ...lead("box/t1"), offline: true as const };
    expect(leadPlaces([away], [listed("infra", "box/t1")], "studio", null)).toMatchObject([
      { space: "infra", machine: "box", offline: true },
    ]);
  });

  test("lanes, unlabelled and ended terminals, and the lead in view are left out", () => {
    const others = [
      lead("t1", { labels: { "dori.role": "lane" } }),
      lead("t2", { labels: {} }),
      lead("t3", { state: "finished" }),
      lead("t4"),
    ];
    expect(leadPlaces(others, [], "studio", "t4")).toEqual([]);
  });

  test("several leads are summed up by their machines, each once", () => {
    const places = leadPlaces([lead("t1"), lead("t2"), lead("box/t1")], [], "studio", null);
    expect(leadMachines(places)).toBe("studio, box");
  });
});
