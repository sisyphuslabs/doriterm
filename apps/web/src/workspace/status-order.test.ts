import type { Terminal } from "@doriface/protocol";
import { STATUS_ORDER, type AgentStatus } from "@doriface/ui";
import { describe, expect, test } from "bun:test";
import { resolveKeymap } from "../keys/keymap.ts";
import { agentTree } from "./agent-tree.ts";
import type { LayoutTab } from "./layout-model.ts";
import type { ListedSpace } from "./model.ts";
import { paletteCommands } from "./palette-commands.ts";
import { spaceTabRows } from "./phone-space-rows.ts";
import { agentGroups } from "./sidebar-model.ts";
import { tabEntry } from "./tab-entry.ts";

const SEEN = STATUS_ORDER.filter((status) => status !== "unknown");

const terminal = (address: string, state: AgentStatus, fields: Partial<Terminal> = {}): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work/api",
  labels: { space: "api" },
  screen: "exact",
  state: "live",
  reported: true,
  status: { state } as unknown as NonNullable<Terminal["status"]>,
  ...fields,
});

/** One terminal per state, fed least urgent first so a surface that keeps feed order fails. */
const fleet = SEEN.toReversed().map((state) => terminal(`t-${state}`, state));

const pairs = SEEN.flatMap((a) => SEEN.filter((b) => b !== a).map((b) => [a, b] as const));
const urgent = (a: AgentStatus, b: AgentStatus): AgentStatus =>
  STATUS_ORDER.indexOf(a) < STATUS_ORDER.indexOf(b) ? a : b;

const tab = (addresses: readonly string[]): LayoutTab => ({
  key: "tab",
  id: "tab",
  space: "api",
  spaceKey: "space:api",
  machine: null,
  name: "",
  root: { id: "root", type: "row", children: [] },
  pinned: false,
  panes: addresses.map((address) => ({ id: `pane-${address}`, address, mod: null, props: null })),
  readOnly: null,
  transient: false,
});

const space = (panes: readonly string[]): ListedSpace => ({
  id: "space:api",
  name: "api",
  tabs: 1,
  addresses: [...panes],
  tabPanes: [panes],
  tabNames: [""],
  tabPins: [false],
  dir: "/work/api",
});

describe("one state order everywhere: Needs you, Done, Working, Idle (#3020)", () => {
  test("STATUS_ORDER is the design's order", () => {
    expect(STATUS_ORDER).toEqual(["blocked", "done", "working", "idle", "unknown"]);
  });

  test("the agents list's sections", () => {
    expect(agentGroups(fleet, 0, "status").map((group) => group.key)).toEqual(SEEN);
  });

  test("the command palette's agent rows", () => {
    const rows = paletteCommands({
      terminals: fleet,
      host: "studio",
      route: "relay",
      platform: "mac",
      keymap: resolveKeymap("mac", new Map()),
      actions: [],
    }).filter((command) => command.group === "Agents");
    expect(rows.map((command) => command.status)).toEqual(SEEN);
  });

  test.each(pairs)("a split tab's glyph and a phone space's row read %s over %s by the order", (a, b) => {
    const panes = [terminal("p1", a), terminal("p2", b)];
    const byAddress = new Map(panes.map((each) => [each.address, each]));
    expect(tabEntry(tab(["p1", "p2"]), 1, byAddress).status).toBe(urgent(a, b));
    expect(spaceTabRows(space(["p1", "p2"]), panes, 0)[0]?.status).toBe(urgent(a, b));
  });

  test("a parent that is done itself ranks over a working sub-agent", () => {
    const rows = agentTree([terminal("t1", "done"), terminal("t2", "working", { parent: "t1" })]);
    expect(rows[0]?.urgency).toBe("done");
  });
});
