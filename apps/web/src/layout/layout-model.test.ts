import type { JsonObject, Terminal } from "@doriface/protocol";
import { docSpaces, panesOf, tabsOf } from "@doriface/protocol/layout";
import { describe, expect, test } from "bun:test";
import { adoptLoose, buildTabs } from "./build-tabs.ts";
import { afterClosing, keepTransient, pick } from "./pick-tab.ts";
import { awayCore, blockFor, borrowed, borrowedAddresses, endedWith } from "./borrowed.ts";
import { keepMounts, newMounts } from "./mounts.ts";
import { layoutIds, looseKey } from "./terminal-ids.ts";
import { TRANSIENT, type LayoutTab } from "./layout-model.ts";
import { NO_VIEW } from "./view.ts";
import { HOME_SPACE } from "./placement.ts";
import { absentPanes, absentRemotePanes } from "../workspace/use-dead-panes.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

const here: MachineLayout = {
  machine: null,
  machineId: null,
  doc: null,
  loaded: true,
  readOnly: null,
  edit: () => Promise.resolve(true),
};

const live: Terminal = {
  address: "t1",
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work",
  labels: {},
  screen: "exact",
  state: "live",
};

test("the first live terminal shown alone is kept when a new tab opens, on this machine or another", () => {
  const [alone] = buildTabs([here], [live]);
  expect(alone?.transient).toBe(true);
  const tab = alone ?? null;
  expect(keepTransient(tab, "t2", true)).toBe("with-new");
  // buildTabs stops showing it once any document holds a tab, so a tab on another machine would hide it.
  expect(keepTransient(tab, "build-box/t1", true)).toBe("apart");
  expect(keepTransient(tab, "t2", false)).toBe("apart");
  expect(keepTransient(tab, "t1", true)).toBeNull();
  const loose: LayoutTab | null = tab === null ? null : { ...tab, key: looseKey("t1", layoutIds([here])) };
  expect(keepTransient(loose, "build-box/t1", true)).toBeNull();
});

const rowOf = (...children: JsonObject[]): JsonObject => ({
  spaces: [
    { id: "spc", name: "", folder: "/w", tabs: [{ id: "tb", name: "", root: { id: "tb", type: "row", children } }] },
  ],
});

/** A machine's layout by what the reading core calls it, as useLayout's `layoutOf` finds it. */
const among =
  (...layouts: readonly MachineLayout[]) =>
  (machine: string | null): MachineLayout | undefined =>
    layouts.find((layout) => layout.machine === machine);

/** The block as written, or an empty one where none could be: a test that expects a block fails on the empty one. */
const blockOf = (block: JsonObject | null): JsonObject => block ?? {};

describe("a pane that shows another machine's terminal", () => {
  const home: MachineLayout = { ...here, coreId: "id-here" };
  const box: MachineLayout = { ...here, machine: "build-box", machineId: "id-box", coreId: "id-box" };
  const of = among(home, box);

  test("its block names the machine by its core's permanent id, never by a name; a terminal at home is plain", () => {
    expect(blockFor("p", "build-box/t3", null, of)?.["content"]).toEqual({
      mod: "doriterm.terminal",
      props: { machine: "id-box", terminal: "t3" },
    });
    expect(blockFor("p", "t1", "build-box", of)?.["content"]).toEqual({
      mod: "doriterm.terminal",
      props: { machine: "id-here", terminal: "t1" },
    });
    expect(blockFor("p", "t1", null, of)?.["content"]).toEqual({ terminal: "t1" });
    expect(blockFor("p", "build-box/t3", "build-box", of)?.["content"]).toEqual({ terminal: "t3" });
  });

  test("a machine whose core names no permanent id gets no block: nothing is written that a reader could misread", () => {
    const unnamed = among(here, { ...box, coreId: "" });
    expect(awayCore("t1", "build-box", unnamed)).toBeNull();
    expect(blockFor("p", "t1", "build-box", unnamed)).toBeNull();
    expect(awayCore("build-box/t3", null, unnamed)).toBeNull();
    expect(blockFor("p", "build-box/t3", null, unnamed)).toBeNull();
    expect(blockFor("p", "gone/t3", null, unnamed)).toBeNull();
    // Its own terminals need no id.
    expect(awayCore("t1", null, unnamed)).toBeUndefined();
    expect(blockFor("p", "t1", null, unnamed)?.["content"]).toEqual({ terminal: "t1" });
  });

  test("the tab shows it as a terminal by its own address, beside the tab's own, and only it reads as borrowed", () => {
    const doc = rowOf(blockOf(blockFor("p1", "t1", null, of)), blockOf(blockFor("p2", "build-box/t3", null, of)));
    const [tab] = buildTabs([{ ...home, doc }, box], []);
    expect(tab?.panes).toEqual([
      { id: "p1", address: "t1", mod: null, props: null },
      { id: "p2", address: "build-box/t3", mod: null, props: null },
    ]);
    expect(tab?.panes.map((pane) => tab !== undefined && borrowed(tab, pane))).toEqual([false, true]);
    const [away] = buildTabs([home, { ...box, doc: rowOf(blockOf(blockFor("p1", "t1", "build-box", of))) }], []);
    expect(away?.panes.map((pane) => [pane.address, borrowed(away, pane)])).toEqual([["t1", true]]);
  });

  test("every document's borrowed terminals are listed by address, and none of a machine's own", () => {
    const local = {
      ...home,
      doc: rowOf(blockOf(blockFor("p1", "t1", null, of)), blockOf(blockFor("p2", "build-box/t3", null, of))),
    };
    const remote = {
      ...box,
      doc: rowOf(
        blockOf(blockFor("p3", "build-box/t4", "build-box", of)),
        blockOf(blockFor("p4", "t9", "build-box", of)),
      ),
    };
    expect([...borrowedAddresses([local, remote])].toSorted()).toEqual(["build-box/t3", "t9"]);
  });
});

const tabOf = (id: string, ...children: JsonObject[]): JsonObject => ({
  id,
  name: "",
  root: { id, type: "row", children },
});
const terminalOf = (address: string): Terminal => ({ ...live, address });
const listedAs = (name: string, id: string) => ({
  host: name,
  id,
  name,
  state: "connected",
  target: name,
  version: "0.1.48",
});
const addresses = (tabs: readonly LayoutTab[]): (string | null)[][] =>
  tabs.map((tab) => tab.panes.map((pane) => pane.address));

// #3695 review: A's `t3` dragged into B's tab was saved as `{on: "", terminal: "t3"}`, which a client on B read as
// B's own `t3`. Two cores that each run a `t3`, and each calls the other by a name of its own.
describe("a borrowed pane read from two cores that each run a terminal of the same local id", () => {
  // On core A, which calls B "studio": A's t3 goes into B's tab, beside B's t1. B's own t3 has a tab of its own.
  const aSelf: MachineLayout = { ...here, coreId: "id-a" };
  const bFromA: MachineLayout = { ...here, machine: "studio", machineId: "id-b", coreId: "id-b" };
  const dropped = blockOf(blockFor("p-away", "t3", "studio", among(aSelf, bFromA)));
  const bDoc: JsonObject = {
    spaces: [
      {
        id: "spc",
        name: "",
        folder: "/w",
        tabs: [
          tabOf("own", blockOf(blockFor("p-own", "studio/t3", "studio", among(aSelf, bFromA)))),
          tabOf("mixed", blockOf(blockFor("p-home", "studio/t1", "studio", among(aSelf, bFromA))), dropped),
        ],
      },
    ],
  };
  // On core B, which calls A "laptop".
  const bSelf: MachineLayout = { ...here, coreId: "id-b", doc: bDoc };
  const aFromB: MachineLayout = { ...here, machine: "laptop", machineId: "id-a", coreId: "id-a" };

  test("the block names A's core, not a name that means something else on B", () => {
    expect(dropped["content"]).toEqual({ mod: "doriterm.terminal", props: { machine: "id-a", terminal: "t3" } });
  });

  test("a client on B reads it as A's t3: closing the tab ends B's t1 only, and B's own t3 is another terminal", () => {
    const tabs = buildTabs([bSelf, aFromB], []);
    expect(addresses(tabs)).toEqual([["t3"], ["t1", "laptop/t3"]]);
    const [own, mixed] = tabs;
    expect(mixed === undefined ? null : endedWith(mixed)).toEqual(["t1"]);
    expect(own === undefined ? null : endedWith(own)).toEqual(["t3"]);
    expect(mixed?.panes.map((pane) => borrowed(mixed, pane))).toEqual([false, true]);
    // B's home does not adopt A's terminal, and does not take its own t3 for shown twice.
    expect([...borrowedAddresses([bSelf, aFromB])]).toEqual(["laptop/t3"]);
  });

  test("on B, dead-pane cleanup goes by the machine each terminal runs on: neither t3 stands in for the other", () => {
    const tabs = buildTabs([bSelf, aFromB], []);
    const machines = [listedAs("laptop", "id-a")];
    // B's t3 ended while A's runs: only B's own pane is asked about, on B.
    const aLive = new Set(["t1", "laptop/t3"]);
    expect(absentPanes(tabs, aLive)).toEqual(["t3"]);
    expect(absentRemotePanes(tabs, aLive, machines).size).toBe(0);
    // A's t3 ended while B's runs: the borrowed pane is asked about on A, and B's own t3 is left alone.
    const bLive = new Set(["t1", "t3"]);
    expect(absentPanes(tabs, bLive)).toEqual([]);
    expect([...absentRemotePanes(tabs, bLive, machines)]).toEqual([["laptop/t3", "id-a"]]);
  });

  test("a client on A reads the same document as its own t3 shown in B's tab, borrowed there and never ended with it", () => {
    const tabs = buildTabs([aSelf, { ...bFromA, doc: bDoc }], [terminalOf("t3")]);
    expect(addresses(tabs)).toEqual([["studio/t3"], ["studio/t1", "t3"]]);
    const mixed = tabs[1];
    expect(mixed === undefined ? null : endedWith(mixed)).toEqual(["studio/t1"]);
    expect(mixed?.panes.map((pane) => borrowed(mixed, pane))).toEqual([false, true]);
    // A's own layout does not adopt its t3 back while B's tab shows it.
    expect([...borrowedAddresses([aSelf, { ...bFromA, doc: bDoc }])]).toEqual(["t3"]);
  });

  test("B renaming A changes nothing saved: the same block resolves under the new name", () => {
    const tabs = buildTabs([bSelf, { ...aFromB, machine: "old-laptop" }], []);
    expect(addresses(tabs)).toEqual([["t3"], ["t1", "old-laptop/t3"]]);
  });

  test("a client on B that has not added A keeps the block as a panel: no terminal of B's is taken for it", () => {
    const tabs = buildTabs([bSelf], []);
    expect(tabs[1]?.panes).toEqual([
      { id: "p-home", address: "t1", mod: null, props: null },
      { id: "p-away", address: null, mod: "doriterm.terminal", props: { machine: "id-a", terminal: "t3" } },
    ]);
    const mixed = tabs[1];
    expect(mixed === undefined ? null : endedWith(mixed)).toEqual(["t1"]);
    // Nothing asks about it: it is no terminal of this reader's, so no cleanup drops its block.
    expect(absentPanes(tabs, new Set())).toEqual(["t3", "t1"]);
    expect(absentRemotePanes(tabs, new Set(), []).size).toBe(0);
    expect(borrowedAddresses([bSelf]).size).toBe(0);
  });
});

test("an added machine's loose tab keeps its key when the machine is renamed, so it stays the tab in view (#459)", () => {
  const box = (name: string): MachineLayout => ({
    ...here,
    machine: name,
    machineId: "id-box",
    readOnly: "the layout is loading",
  });
  const [before] = buildTabs([here, box("build-box")], [], ["build-box/t1"]);
  const [after] = buildTabs([here, box("build-renamed")], [], ["build-renamed/t1"]);
  expect(after?.key).toBe(before?.key ?? "");
  expect(after?.panes.map((pane) => pane.address)).toEqual(["build-renamed/t1"]);
});

test("a terminal shown alone, or loose, takes edits as its machine's layout does: offline only with no layout for it (#2721)", () => {
  expect(buildTabs([here], [live]).map((tab) => tab.readOnly)).toEqual([null]);
  const loading = { ...here, readOnly: "the layout is loading" };
  expect(buildTabs([loading], [], ["t1"]).map((tab) => tab.readOnly)).toEqual(["the layout is loading"]);
  expect(buildTabs([here], [], ["box/t1"]).map((tab) => tab.readOnly)).toEqual(["the machine is offline"]);
});

test("a live terminal is shown alone only while the core has no layout; a layout whose tabs were all closed shows none (#354)", () => {
  expect(buildTabs([here], [live]).map((tab) => tab.transient)).toEqual([true]);
  expect(buildTabs([{ ...here, doc: { spaces: [] } }], [live])).toEqual([]);
});

test("closing the tab in view shows the last of the others, so the keyboard lands in a terminal that is left", () => {
  const [alone] = buildTabs([here], [live]);
  if (alone === undefined) throw new Error("no tab for the live terminal");
  const tabs = [
    { ...alone, key: "inherited" },
    { ...alone, key: "remaining" },
    { ...alone, key: "closed" },
  ];
  expect(afterClosing(tabs, "closed")).toBe("remaining");
  expect(afterClosing(tabs, "remaining")).toBe("closed");
  expect(afterClosing(tabs, "inherited")).toBe("remaining");
  expect(afterClosing([alone], alone.key)).toBeNull();
});

test("closing a space's last tab shows the space that takes its place, else the last, on the tab it showed last", () => {
  const [alone] = buildTabs([here], [live]);
  if (alone === undefined) throw new Error("no tab for the live terminal");
  const tab = (key: string, spaceKey: string): LayoutTab => ({ ...alone, key, spaceKey });
  const tabs = [tab("a1", "a"), tab("b1", "b"), tab("c1", "c"), tab("c2", "c")];
  expect(afterClosing(tabs, "b1", { c: "c2" })).toBe("c2");
  expect(afterClosing(tabs, "b1")).toBe("c1");
  expect(afterClosing(tabs.slice(0, 2), "b1")).toBe("a1");
});

test("closing the tab in view onto a loose tab that inherited a refused write's view keeps it selected once it is saved", () => {
  const [alone] = buildTabs([here], [live]);
  if (alone === undefined) throw new Error("no tab for the live terminal");
  const doc: LayoutTab = { ...alone, key: "doc", spaceKey: "a", transient: false };
  const loose: LayoutTab = { ...alone, key: "loose:t1", spaceKey: "loose:t1", mount: "refused" };
  const other: LayoutTab = { ...doc, key: "other", spaceKey: "c" };
  const next = afterClosing([doc, loose, other], "doc");
  expect(pick([loose, other], { ...NO_VIEW, active: next }).active?.key).toBe("loose:t1");
  // The tab that saves it takes over the same view (keepMounts), so it is found by that mount, not by the loose key.
  const saved: LayoutTab = { ...doc, key: "saved", spaceKey: "b", mount: "refused" };
  expect(pick([other, saved], { ...NO_VIEW, active: next }).active?.key).toBe("saved");
});

const alone = (address: string): LayoutTab => ({
  key: TRANSIENT,
  id: TRANSIENT,
  space: "",
  spaceKey: "space:",
  machine: null,
  name: "",
  root: { children: [], id: "", type: "row" },
  panes: [{ id: TRANSIENT, address, mod: null, props: null }],
  readOnly: null,
  pinned: false,
  transient: false,
});
const shownAlone = (address: string): LayoutTab => ({ ...alone(address), transient: true });
const docTab = (key: string, pane: string, address: string): LayoutTab => ({
  ...alone(address),
  key,
  id: key,
  panes: [{ id: pane, address, mod: null, props: null }],
});

describe("keepMounts: a document tab that takes over a terminal shown alone keeps its view (#381)", () => {
  const none = layoutIds([here]);

  test("the tab written for it is mounted where the lone tab was, its pane too, and stays so", () => {
    const mounts = newMounts();
    keepMounts([shownAlone("box/t2")], mounts, none);
    const [taken] = keepMounts([docTab("core/tb1", "p1", "box/t2")], mounts, none);
    expect(taken?.mount).toBe(TRANSIENT);
    expect(taken?.panes[0]?.mount).toBe(TRANSIENT);
    expect(taken?.key).toBe("core/tb1");
    expect(taken?.panes[0]?.id).toBe("p1");
    const [again] = keepMounts([docTab("core/tb1", "p1", "box/t2"), docTab("core/tb2", "p2", "box/t3")], mounts, none);
    expect(again?.mount).toBe(TRANSIENT);
  });

  test("a tab for a terminal never shown alone mounts under its own key", () => {
    const mounts = newMounts();
    const [tab] = keepMounts([docTab("core/tb1", "p1", "box/t2")], mounts, none);
    expect(tab?.mount).toBeUndefined();
  });

  test("a tab that first showed without the take-over does not take it later, so its view never moves", () => {
    const mounts = newMounts();
    keepMounts([docTab("core/tb1", "p1", "box/t2")], mounts, none);
    keepMounts([shownAlone("box/t2")], mounts, none);
    const [tab] = keepMounts([docTab("core/tb1", "p1", "box/t2")], mounts, none);
    expect(tab?.mount).toBeUndefined();
  });

  test("a loose tab adopted into its machine's layout keeps the selection in the tab that took its view (#495)", () => {
    const ids = layoutIds([here]);
    const key = looseKey("box/t2", ids);
    const mounts = newMounts();
    keepMounts([docTab("core/tb0", "p0", "t1"), { ...shownAlone("box/t2"), key, id: key }], mounts, none);
    const tabs = keepMounts([docTab("core/tb0", "p0", "t1"), docTab("box/tb1", "p1", "box/t2")], mounts, none);
    const view = { active: key, focused: { [key]: TRANSIENT }, zoomed: {}, spaces: {}, seen: {} };
    expect(pick(tabs, view).active?.key).toBe("box/tb1");
    expect(pick(tabs, view).focused?.address).toBe("box/t2");
    expect(pick(tabs, { ...view, active: "gone" }).active?.key).toBe("core/tb0");
  });

  test("a loose tab that outlives the document tab that showed its terminal keeps that tab's keys and its selection", () => {
    const ids = layoutIds([here]);
    const key = looseKey("box/t2", ids);
    const mounts = newMounts();
    keepMounts([docTab("core/tb0", "p0", "t1"), docTab("box/tb1", "p1", "box/t2")], mounts, ids);
    // The document read back without box/tb1 (its write was never saved); the terminal stays here as a loose tab.
    const tabs = keepMounts([docTab("core/tb0", "p0", "t1"), { ...shownAlone("box/t2"), key, id: key }], mounts, ids);
    expect(tabs[1]?.mount).toBe("box/tb1");
    expect(tabs[1]?.panes[0]?.mount).toBe("p1");
    const view = { active: "box/tb1", focused: { "box/tb1": "p1" }, zoomed: {}, spaces: {}, seen: {} };
    expect(pick(tabs, view).active?.key).toBe(key);
    // Written again later (a retry that saved), the document tab takes the same keys back: the view never moves.
    const [, written] = keepMounts([docTab("core/tb0", "p0", "t1"), docTab("box/tb7", "p7", "box/t2")], mounts, ids);
    expect(written?.mount).toBe("box/tb1");
    expect(written?.panes[0]?.mount).toBe("p1");
  });

  test("a loose tab's view is taken over when its machine's rename and the adoption show in one render (#1775)", () => {
    const box = (name: string): MachineLayout => ({ ...here, machine: name, machineId: "id-box" });
    const before = layoutIds([here, box("build-box")]);
    const key = looseKey("build-box/t2", before);
    const mounts = newMounts();
    keepMounts([docTab("core/tb0", "p0", "t1"), { ...shownAlone("build-box/t2"), key, id: key }], mounts, before);
    const after = layoutIds([here, box("build-renamed")]);
    const adopted = docTab("id-box/tb1", "p1", "build-renamed/t2");
    const tabs = keepMounts([docTab("core/tb0", "p0", "t1"), adopted], mounts, after);
    const view = { active: key, focused: { [key]: TRANSIENT }, zoomed: {}, spaces: {}, seen: {} };
    expect(pick(tabs, view).active?.key).toBe("id-box/tb1");
    expect(pick(tabs, view).focused?.address).toBe("build-renamed/t2");
  });

  test("a loose tab first shown before its machine is listed is taken over when the listing and the adoption show in one render (#2107)", () => {
    const key = looseKey("box/t2", none);
    const mounts = newMounts();
    keepMounts([docTab("core/tb0", "p0", "t1"), { ...shownAlone("box/t2"), key, id: key }], mounts, none);
    const listed = layoutIds([here, { ...here, machine: "box", machineId: "id-box" }]);
    const tabs = keepMounts([docTab("core/tb0", "p0", "t1"), docTab("id-box/tb1", "p1", "box/t2")], mounts, listed);
    const view = { active: key, focused: { [key]: TRANSIENT }, zoomed: {}, spaces: {}, seen: {} };
    expect(pick(tabs, view).active?.key).toBe("id-box/tb1");
    expect(pick(tabs, view).focused?.address).toBe("box/t2");
  });

  test("a loose tab listed in one render and saved in a later one leaves no mount for a later tab on its address (#2141)", () => {
    const key = looseKey("box/t2", none);
    const mounts = newMounts();
    keepMounts([docTab("core/tb0", "p0", "t1"), { ...shownAlone("box/t2"), key, id: key }], mounts, none);
    const listed = layoutIds([here, { ...here, machine: "box", machineId: "id-box" }]);
    const relisted = looseKey("box/t2", listed);
    keepMounts(
      [docTab("core/tb0", "p0", "t1"), { ...shownAlone("box/t2"), key: relisted, id: relisted }],
      mounts,
      listed,
    );
    keepMounts([docTab("core/tb0", "p0", "t1"), docTab("id-box/tb1", "p1", "box/t2")], mounts, listed);
    const [, later] = keepMounts(
      [docTab("core/tb0", "p0", "t1"), docTab("id-box/tb2", "p2", "box/t2")],
      mounts,
      listed,
    );
    expect(later?.mount).toBeUndefined();
  });

  test("two document tabs never share the lone tab's mount", () => {
    const mounts = newMounts();
    keepMounts([shownAlone("box/t2")], mounts, none);
    keepMounts([docTab("core/tb1", "p1", "box/t2")], mounts, none);
    keepMounts([shownAlone("box/t9")], mounts, none);
    const tabs = keepMounts([docTab("core/tb1", "p1", "box/t2"), docTab("core/tb9", "p9", "box/t9")], mounts, none);
    expect(tabs.map((tab) => tab.mount ?? tab.key)).toEqual([TRANSIENT, "core/tb9"]);
  });
});

const loose = (address: string, cwd: string, fields: Partial<Terminal> = {}): Terminal =>
  ({
    address,
    argv: ["sh"],
    cols: 80,
    rows: 24,
    created_ms: 0,
    cwd,
    labels: {},
    screen: "exact",
    state: "live",
    ...fields,
  }) as Terminal;
const ids = (): ((prefix: "tb" | "p" | "spc") => string) => {
  let n = 0;
  return (prefix) => `${prefix}${(n += 1)}`;
};
const saved: JsonObject = {
  spaces: [
    {
      id: "spc-w",
      name: "",
      folder: "/w",
      tabs: [
        {
          id: "tb-x",
          name: "",
          root: { children: [{ content: { terminal: "t1" }, id: "p-x", type: "block" }], id: "tb-x", type: "row" },
        },
      ],
    },
    { id: "spc-api", name: "", folder: "/w/api", tabs: [] },
  ],
};
const where = (doc: JsonObject | null) =>
  doc === null ? null : tabsOf(doc).map((tab) => [tab.space, panesOf(tab.root).map((pane) => pane.terminal)]);

describe("adoptLoose (#404)", () => {
  test("a terminal no tab shows goes to the deepest space whose folder holds it, else to spaces named after its work", () => {
    const adopted = adoptLoose(
      saved,
      [loose("t1", "/w"), loose("t2", "/w/api/src"), loose("t3", "/w/web"), loose("t4", "/tmp"), loose("t5", "/srv")],
      ids(),
    );
    expect(where(adopted)).toEqual([
      ["spc-w", ["t1"]],
      ["spc-w", ["t3"]],
      ["spc-api", ["t2"]],
      ["spc7", ["t4"]],
      ["spc10", ["t5"]],
    ]);
    // #2670: a space made for a loose terminal keeps its folder and saves no name, so it is named after its work, never a
    // generic Home.
    expect(
      adopted === null
        ? null
        : docSpaces(adopted)
            .slice(-2)
            .map((space) => [space.id, space.name, space.folder]),
    ).toEqual([
      ["spc7", "", "/tmp"],
      ["spc10", "", "/srv"],
    ]);
  });

  test("nothing to adopt writes nothing: shown and finished terminals stay as they are", () => {
    expect(adoptLoose(saved, [loose("t1", "/w"), loose("t6", "/w", { state: "finished" })])).toBeNull();
  });

  test("a terminal another one started (an agent's worker, on this machine or from another) is adopted like any (#2467)", () => {
    const adopted = adoptLoose(
      saved,
      [loose("t7", "/tmp", { parent: "t1", labels: { space: "lanes" } }), loose("t8", "/w", { parent: "box/t3" })],
      ids(),
    );
    expect(where(adopted)).toEqual([
      ["spc-w", ["t1"]],
      ["spc-w", ["t8"]],
      ["spc3", ["t7"]],
    ]);
  });

  test("a terminal that End is ending is not adopted back: its closed tab stays closed while its program goes (#2122)", () => {
    expect(adoptLoose(saved, [loose("t6", "/w", { labels: { "herdr.end": "1" } })])).toBeNull();
  });

  test("a terminal labelled with a space goes to the space of that name, made when there is none (#395)", () => {
    const adopted = adoptLoose(
      saved,
      [
        loose("t2", "/w/api", { labels: { space: "api-x" } }),
        loose("t3", "/tmp", { labels: { space: "api-x" } }),
        loose("t4", "/tmp"),
      ],
      ids(),
    );
    expect(adopted === null ? null : docSpaces(adopted).map((space) => [space.name, space.tabs.length])).toEqual([
      ["", 1],
      ["", 0],
      ["api-x", 2],
      ["", 1],
    ]);
  });

  test("a terminal labelled with herdr-app's space id goes to that space when the document has it, else by its space name", () => {
    const adopted = adoptLoose(
      saved,
      [
        loose("t2", "/tmp", { labels: { "herdr.space": "spc-api", space: "other" } }),
        loose("t3", "/tmp", { labels: { "herdr.space": "spc-gone", space: "other" } }),
      ],
      ids(),
    );
    expect(adopted === null ? null : docSpaces(adopted).map((space) => [space.name, space.tabs.length])).toEqual([
      ["", 1],
      ["", 1],
      ["other", 1],
    ]);
  });

  test("a Home space made in this adoption for a terminal labelled Home is the one unlabelled terminals join", () => {
    const adopted = adoptLoose(null, [loose("t1", "/a", { labels: { space: HOME_SPACE } }), loose("t2", "/b")], ids());
    expect(adopted === null ? null : docSpaces(adopted).map((space) => [space.name, space.tabs.length])).toEqual([
      [HOME_SPACE, 2],
    ]);
  });

  test("tabs follow the order the terminals started, not hc's text order of their addresses (#1269)", () => {
    const listed = [loose("t10", "/a", { created_ms: 20 }), loose("t9", "/a", { created_ms: 10 })];
    expect(where(adoptLoose(null, listed, ids()))).toEqual([
      ["spc3", ["t9"]],
      ["spc3", ["t10"]],
    ]);
    const sameMs = [loose("t10", "/a"), loose("t9", "/a")];
    expect(where(adoptLoose(null, sameMs, ids()))).toEqual([
      ["spc3", ["t9"]],
      ["spc3", ["t10"]],
    ]);
  });

  test("adopting again adopts nothing more, and a space made once is the one later siblings join", () => {
    const once = adoptLoose(null, [loose("t1", "/a")], ids());
    expect(once === null ? null : adoptLoose(once, [loose("t1", "/a")])).toBeNull();
    const again = ids();
    const twice =
      once === null ? null : adoptLoose(once, [loose("t1", "/a"), loose("t2", "/a/src"), loose("t3", "/b")], again);
    expect(
      twice === null ? null : docSpaces(twice).map((space) => [space.name, space.folder, space.tabs.length]),
    ).toEqual([
      ["", "/a", 2],
      ["", "/b", 1],
    ]);
  });
});
