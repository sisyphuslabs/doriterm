import { describe, expect, test } from "bun:test";
import type { Terminal } from "@doriface/protocol";
import type { LayoutTab } from "./layout-model.ts";
import { pendingRenames } from "./rename-migration.ts";

const terminal = (address: string, labels: Record<string, string> = {}): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/w",
  labels,
  screen: "exact",
  state: "live",
});
const tab = (name: string, addresses: readonly (string | null)[], transient = false): LayoutTab => ({
  key: name,
  id: name,
  space: "s",
  spaceKey: "s",
  machine: null,
  name,
  root: { kind: "leaf" } as never,
  pinned: false,
  panes: addresses.map((address, index) => ({ id: `p${index}`, address, mod: null, props: null })),
  readOnly: null,
  transient,
});

describe("pendingRenames", () => {
  test("a named one-pane tab over an unrenamed terminal is copied onto it", () => {
    expect(pendingRenames([tab("deploy", ["t1"])], [terminal("t1")])).toEqual([{ address: "t1", name: "deploy" }]);
  });

  test("a terminal already renamed, a split tab, an unnamed or unsaved tab are left alone", () => {
    const terminals = [terminal("t1", { "herdr.name": "mine" }), terminal("t2"), terminal("t3")];
    const tabs = [tab("a", ["t1"]), tab("b", ["t2", "t3"]), tab("", ["t2"]), tab("c", ["t3"], true)];
    expect(pendingRenames(tabs, terminals)).toEqual([]);
  });

  test("the copy is idempotent: once the label is there nothing is pending", () => {
    expect(pendingRenames([tab("deploy", ["t1"])], [terminal("t1", { "herdr.name": "deploy" })])).toEqual([]);
  });
});
