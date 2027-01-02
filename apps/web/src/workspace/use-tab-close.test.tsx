import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { JsonObject, Terminal } from "@doriface/protocol";
import { panesOf, tabsOf } from "@doriface/protocol/layout";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NO_VIEW, type View } from "../layout/view.ts";
import { blockFor } from "../layout/borrowed.ts";
import { buildTabs } from "../layout/build-tabs.ts";
import { type LayoutTab } from "../layout/layout-model.ts";
import { tabInstance } from "../layout/find-tab.ts";
import { type TabClose, useTabClose } from "./use-tab-close.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

let root: Root;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
});

const live = (address: string): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work",
  labels: {},
  screen: "exact",
  state: "live",
});

/** This core's layout over `doc`, keeping what each edit writes. */
function layoutOver(doc: JsonObject, writes: (JsonObject | null)[]): MachineLayout {
  const here: MachineLayout = {
    machine: null,
    machineId: null,
    coreId: "id-here",
    doc,
    loaded: true,
    readOnly: null,
    edit: (change) => {
      const next = change(doc);
      writes.push(next);
      return Promise.resolve(next !== null);
    },
  };
  return here;
}

const row = (id: string, address: string) => ({
  id,
  name: "",
  root: { id, type: "row", children: [blockFor(`${id}-p`, address, null, () => undefined) ?? {}] },
});

/** Renders useTabClose with `tabs[at]` in view; `view` is what the screen shows after a close. */
async function closing(tabs: readonly LayoutTab[], at: number, layout: MachineLayout) {
  const seen: { got?: TabClose; view: View; told: string[] } = { view: NO_VIEW, told: [] };
  function Probe(): null {
    seen.got = useTabClose(
      tabs,
      tabs[at] ?? null,
      {},
      () => layout,
      () => undefined,
      (change) => {
        seen.view = typeof change === "function" ? change(seen.view) : change;
      },
      () => () => undefined,
      (message) => seen.told.push(message),
    );
    return null;
  }
  await act(async () => root.render(<Probe />));
  if (seen.got === undefined) throw new Error("the hook did not render");
  return { ...seen.got, seen };
}

const terminals = (doc: JsonObject | null | undefined): (string | null)[] =>
  doc === null || doc === undefined ? [] : tabsOf(doc).flatMap((tab) => panesOf(tab.root).map((pane) => pane.terminal));

test("closing the tab in view in a second space shows the next tab of that space (#5410 review)", async () => {
  const doc: JsonObject = {
    spaces: [
      { id: "one", name: "", folder: "/w", tabs: [row("a", "t1")] },
      { id: "two", name: "", folder: "/w", tabs: [row("b", "t2"), row("c", "t3"), row("d", "t4")] },
    ],
  };
  const writes: (JsonObject | null)[] = [];
  const layout = layoutOver(doc, writes);
  const tabs = buildTabs([layout], ["t1", "t2", "t3", "t4"].map(live));
  const { closeTab, seen } = await closing(tabs, 2, layout);
  await act(async () => closeTab(tabs[2]?.key ?? ""));
  expect(terminals(writes[0])).toEqual(["t1", "t2", "t4"]);
  expect(seen.view.active).toBe(tabs[3]?.key ?? "");
});

test("closing the tab in view of two with one id stays in their space, on the other (#5410 review)", async () => {
  const doc: JsonObject = {
    spaces: [
      { id: "one", name: "", folder: "/w", tabs: [row("a", "t1")] },
      { id: "two", name: "", folder: "/w", tabs: [row("dup", "t2"), row("dup", "t3")] },
    ],
  };
  const writes: (JsonObject | null)[] = [];
  const layout = layoutOver(doc, writes);
  const tabs = buildTabs([layout], ["t1", "t2", "t3"].map(live));
  const picked = tabs[1];
  if (picked === undefined) throw new Error("no second tab");
  const { closeTab, seen } = await closing(tabs, 1, layout);
  await act(async () => closeTab(tabInstance(picked)));
  expect(terminals(writes[0])).toEqual(["t1", "t3"]);
  expect(seen.view.active).toBe(tabs[2]?.key ?? "");
});

test("a tab of this screen's own among several picked does not keep the others open (#5410 review)", async () => {
  const doc: JsonObject = {
    spaces: [{ id: "one", name: "", folder: "/w", tabs: [row("a", "t1"), row("b", "t2"), row("c", "t3")] }],
  };
  const writes: (JsonObject | null)[] = [];
  const layout = layoutOver(doc, writes);
  const tabs = buildTabs([layout], ["t1", "t2", "t3", "t9"].map(live), ["t9"]);
  expect(tabs.map((tab) => tab.transient)).toEqual([false, false, false, true]);
  const { closeTabSet, seen } = await closing(tabs, 0, layout);
  await act(async () => closeTabSet(tabs.slice(1)));
  expect(terminals(writes[0])).toEqual(["t1"]);
  expect(seen.told).toEqual([]);
});
