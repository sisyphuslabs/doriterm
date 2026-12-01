import { describe, expect, test } from "bun:test";
import { resolveKeymap } from "../keys/keymap.ts";
import { SECTIONS } from "../settings/settings-sections.tsx";
import type { ListedSpace } from "./model.ts";
import { choiceOf, paletteCommands } from "./palette-commands.ts";
import { jumpCommands, jumpOf } from "./palette-jumps.ts";

const space = (id: string, name: string, machine?: string): ListedSpace => ({
  id,
  name,
  tabs: 0,
  addresses: [],
  tabPanes: [],
  tabNames: [],
  tabPins: [],
  dir: "",
  ...(machine === undefined ? {} : { machine }),
});

describe("the palette's jumps", () => {
  const jumps = jumpCommands([space("local/s1", "doriterm"), space("box/s2", "api", "box")]);

  test("lists each space by its sidebar name, with its machine, then each Settings section", () => {
    expect(jumps.filter((row) => row.group === "Spaces")).toEqual([
      { id: "space:local/s1", label: "doriterm", group: "Spaces" },
      { id: "space:box/s2", label: "api", group: "Spaces", hint: "box" },
    ]);
    expect(jumps.filter((row) => row.group === "Settings").map((row) => row.label)).toEqual(
      SECTIONS.map((section) => section.label),
    );
  });

  test("a space row opens that space, a section row opens Settings at that section", () => {
    expect(choiceOf("space:box/s2")).toEqual({ kind: "space", key: "box/s2" });
    expect(choiceOf("settings:appearance")).toEqual({ kind: "settings", section: "appearance" });
    expect(jumpOf("settings:nowhere")).toBeNull();
    expect(jumpOf("space.new")).toBeNull();
  });

  test("come after every other row the palette lists", () => {
    const commands = paletteCommands({
      terminals: [],
      host: "studio",
      route: "relay",
      platform: "mac",
      keymap: resolveKeymap("mac", new Map()),
      actions: [],
      jumps,
    });
    expect(commands.slice(-jumps.length)).toEqual(jumps);
  });
});
