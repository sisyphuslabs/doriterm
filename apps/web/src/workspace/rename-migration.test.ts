import { describe, expect, test } from "bun:test";
import { HcRpcError, type Terminal } from "@doriface/protocol";
import type { LayoutTab } from "./layout-model.ts";
import { copyRenames, pendingRenames } from "./rename-migration.ts";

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

describe("copyRenames", () => {
  /** Copies `pending` against the core's terminals as they are now, returning the renames written. */
  async function copy(pending: Parameters<typeof copyRenames>[0], now: Record<string, Terminal | "gone">) {
    const written: [string, string][] = [];
    await copyRenames(
      pending,
      async (address) => {
        const found = now[address];
        if (found === undefined || found === "gone") {
          throw new HcRpcError({ code: -32000, message: "gone", data: { kind: "not_found" } });
        }
        return found;
      },
      async (address, name) => void written.push([address, name]),
    );
    return written;
  }

  test("a terminal still unrenamed in the core takes the tab's saved name", async () => {
    expect(await copy([{ address: "t1", name: "deploy" }], { t1: terminal("t1") })).toEqual([["t1", "deploy"]]);
  });

  test("a rename another client made after the list was read stays (#3208)", async () => {
    const renamed = terminal("t1", { "herdr.name": "named-elsewhere" });
    expect(await copy([{ address: "t1", name: "named-here" }], { t1: renamed })).toEqual([]);
  });

  test("a terminal gone or finished meanwhile is not named, and the others still are", async () => {
    const pending = [
      { address: "t1", name: "a" },
      { address: "t2", name: "b" },
      { address: "t3", name: "c" },
    ];
    const finished: Terminal = { ...terminal("t2"), state: "finished" };
    expect(await copy(pending, { t1: "gone", t2: finished, t3: terminal("t3") })).toEqual([["t3", "c"]]);
  });

  test("a read that fails for another reason fails the copy, so the next load tries again", async () => {
    const failing = copyRenames(
      [{ address: "t1", name: "a" }],
      () => Promise.reject(new HcRpcError({ code: -32000, message: "busy", data: { kind: "internal" } })),
      async () => undefined,
    );
    await expect(failing).rejects.toThrow("busy");
  });
});
