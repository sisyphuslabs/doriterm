import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { JsonObject, Terminal } from "@doriface/protocol";
import { docSpaces, panesOf, tabsOf } from "@doriface/protocol/layout";
import { tabKey } from "../layout/view.ts";
import { act, type SetStateAction, startTransition, use } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MachineLayout } from "../layout/use-layout-docs.ts";
import { buildTabs } from "../layout/build-tabs.ts";
import { type LayoutTab } from "../layout/layout-model.ts";
import { type TabOpening, type TabOpeningDeps, useTabOpening } from "./use-tab-opening.ts";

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

interface Seen {
  readonly shown: { key: string; pane: string | null }[];
  readonly keptHere: string[];
  loose: readonly string[];
  readonly written: (JsonObject | null)[];
}

/** This core's layout: its document, and whether the core takes the edit. */
function layoutOf(doc: JsonObject | null, takes: boolean, seen: Seen, readOnly: string | null = null): MachineLayout {
  return {
    machine: null,
    machineId: null,
    doc,
    loaded: true,
    readOnly,
    edit: (change) => {
      const next = change(doc);
      seen.written.push(next);
      return Promise.resolve(takes && next !== null);
    },
  };
}

/**
 * Renders useTabOpening over `layout` (or the one it reads at each render), and hands back the callbacks of that first
 * render, and `rerender` to render the same hook again.
 */
async function opening(
  layout: MachineLayout | undefined | (() => MachineLayout | undefined),
  seen: Seen,
  active: LayoutTab | null = null,
): Promise<TabOpening & { readonly rerender: (wait?: Promise<void>) => Promise<void> }> {
  let got: TabOpening | undefined;
  // Each render's layoutOf answers with that render's layout, as useLayout's closes over its `layouts`.
  const deps = (now = typeof layout === "function" ? layout() : layout): TabOpeningDeps => ({
    active,
    tabs: [],
    terminals: [],
    layoutOf: () => now,
    show: (key, pane) => seen.shown.push({ key, pane }),
    goInstead: () => {
      throw new Error("no other device holds the terminal here");
    },
    keepHere: (address) => seen.keptHere.push(address),
    setLoose: (change: SetStateAction<readonly string[]>) => {
      seen.loose = typeof change === "function" ? change(seen.loose) : change;
    },
  });
  function Probe({ wait }: { readonly wait: Promise<void> | undefined }): null {
    const now = useTabOpening(deps());
    got ??= now;
    if (wait !== undefined) use(wait);
    return null;
  }
  await act(async () => root.render(<Probe wait={undefined} />));
  if (got === undefined) throw new Error("the hook did not render");
  return { ...got, rerender: (wait) => act(async () => startTransition(() => root.render(<Probe wait={wait} />))) };
}

const fresh = (): Seen => ({ shown: [], keptHere: [], loose: [], written: [] });

describe("useTabOpening (#2470 review)", () => {
  test.each([0, 1])("a new terminal appends after A, B, C and is shown when tab %i is focused (#3424)", async (at) => {
    const seen = fresh();
    const doc: JsonObject = {
      spaces: [
        {
          id: "spc",
          folder: "",
          tabs: ["A", "B", "C"].map((id) => ({
            id,
            name: id,
            root: { id, type: "row", children: [{ id: `p-${id}`, type: "block", content: { terminal: id } }] },
          })),
        },
      ],
    };
    const layout = { ...layoutOf(doc, true, seen), pins: new Set(["A"]) };
    const active = buildTabs([layout], [])[at] ?? null;
    const { openTerminal } = await opening(layout, seen, active);
    await act(async () => openTerminal("D"));
    const saved = seen.written[0];
    const tabs = saved === null || saved === undefined ? [] : tabsOf(saved);
    expect(tabs.flatMap((tab) => panesOf(tab.root).map((pane) => pane.terminal))).toEqual(["A", "B", "C", "D"]);
    const last = tabs[3];
    expect(seen.shown).toEqual([
      { key: tabKey(null, last?.id ?? ""), pane: last === undefined ? null : (panesOf(last.root)[0]?.id ?? null) },
    ]);
  });

  test("a second terminal started before the first one's tab was saved goes into the first one's space (#5426)", async () => {
    const seen = fresh();
    const first = { address: "t1", name: "t1", state: "live", cwd: "" } as Terminal;
    // The press sees the first terminal alone; its tab is saved before the second one's run answers.
    const active = buildTabs([layoutOf(null, true, seen)], [first])[0] ?? null;
    expect(active?.transient).toBe(true);
    const saved: JsonObject = {
      spaces: [
        {
          id: "spc",
          folder: "",
          tabs: [
            {
              id: "A",
              name: "",
              root: { id: "A", type: "row", children: [{ id: "p-A", type: "block", content: { terminal: "t1" } }] },
            },
          ],
        },
      ],
    };
    const { openTerminal } = await opening(layoutOf(saved, true, seen), seen, active);
    await act(async () => openTerminal("t2", false, active?.spaceKey));
    const spaces = docSpaces(seen.written[0] ?? {});
    expect(spaces.map((space) => space.id)).toEqual(["spc"]);
    expect(spaces[0]?.tabs).toHaveLength(2);
  });

  test("a terminal opened on a writable machine is written as a new tab holding it, and that tab is shown", async () => {
    const seen = fresh();
    const { openTerminal } = await opening(layoutOf(null, true, seen), seen);
    await act(async () => openTerminal("t7"));
    const doc = seen.written[0];
    const tab = doc === null || doc === undefined ? undefined : tabsOf(doc)[0];
    const panes = tab === undefined ? [] : panesOf(tab.root);
    expect(panes.map((pane) => pane.terminal)).toEqual(["t7"]);
    expect(seen.shown).toEqual([{ key: tabKey(null, tab?.id ?? ""), pane: panes[0]?.id ?? null }]);
    expect(seen.keptHere).toEqual([]);
    expect(seen.loose).toEqual([]);
  });

  test("a machine that takes no edits keeps the terminal on this screen and writes nothing", async () => {
    const seen = fresh();
    const { openTerminal } = await opening(layoutOf(null, true, seen, "read only"), seen);
    await act(async () => openTerminal("t7"));
    expect(seen.keptHere).toEqual(["t7"]);
    expect(seen.written).toEqual([]);
  });

  test("a start asked while the layout was loading writes its tab once the layout has been read since (#381)", async () => {
    const seen = fresh();
    let layout = layoutOf(null, true, seen, "the layout is loading");
    // A start places its terminal with the callbacks of the render it was asked from (useMachineRuns).
    const asked = await opening(() => layout, seen);
    layout = layoutOf(null, true, seen);
    await asked.rerender();
    await act(async () => asked.openTerminal("t7"));
    expect(seen.keptHere).toEqual([]);
    expect(seen.written).toHaveLength(1);
  });

  test("a terminal start uses the layout on screen while a different layout is suspended", async () => {
    const seen = fresh();
    let layout = layoutOf(null, true, seen);
    const asked = await opening(() => layout, seen);
    const pending = Promise.withResolvers<void>();
    layout = layoutOf(null, true, seen, "loading");
    await asked.rerender(pending.promise);
    await act(async () => asked.openTerminal("t7"));
    await act(async () => pending.resolve());
    await act(async () => asked.openTerminal("t8"));
    expect(seen.keptHere).toEqual(["t8"]);
    expect(seen.written).toHaveLength(1);
  });

  test("a write the machine refuses leaves the terminal on this screen as a loose tab", async () => {
    const seen = fresh();
    const { openTerminal } = await opening(layoutOf(null, false, seen), seen);
    await act(async () => openTerminal("t7"));
    expect(seen.loose).toEqual(["t7"]);
  });
});
