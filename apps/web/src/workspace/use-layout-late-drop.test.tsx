import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonObject, Terminal } from "@doriface/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { newTabWrite, terminalRow } from "../layout/pane-writes.ts";
import { tabDragItem } from "./tab-identifiers.ts";
import { type Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

// A drop focuses its pane once the layout is written. What the person picks while that write is on its way is newer, and
// stays in view with the keyboard (#5568).

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-layout-claim.test.tsx.
const view = { HTMLIFrameElement: function NoFrame() {}, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: view.document });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window", "document"]) Reflect.deleteProperty(globalThis, key);
});

const terminal = (address: string): Terminal => ({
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

/** Tabs A, B and C in one space, one terminal each, and D in a space of its own. */
function seeded(): JsonObject {
  const [one, two] = [
    { id: "spc1", folder: "" },
    { id: "spc2", folder: "/other" },
  ];
  const tabs = [
    ["tbA", "pa", "t1", one],
    ["tbB", "pb", "t3", one],
    ["tbC", "pc", "t4", one],
    ["tbD", "pd", "t5", two],
  ] as const;
  let doc: JsonObject | null = null;
  for (const [id, pane, address, space] of tabs)
    doc = newTabWrite(doc, address, { id, name: id, root: terminalRow(id, pane, address) }, space, null).doc;
  if (doc === null) throw new Error("no document");
  return doc;
}

type Edit = Parameters<MachineLayout["edit"]>[0];

/** The layout on a slow line: each write lands, in the document and in its answer, when the test lets it. */
async function mount() {
  let doc = seeded();
  const waiting: (() => void)[] = [];
  const seen: { got?: Layout } = {};
  const edit = (change: Edit): Promise<boolean> =>
    new Promise((answer) => {
      waiting.push(() => {
        const next = change(doc);
        if (next !== null) doc = next;
        answer(next !== null);
      });
    });
  const terminals = ["t1", "t2", "t3", "t4", "t5"].map(terminal);
  function Probe({ now }: { readonly now: JsonObject }) {
    const here: MachineLayout = {
      machine: null,
      machineId: null,
      coreId: "id-here",
      doc: now,
      loaded: true,
      readOnly: null,
      edit,
    };
    seen.got = useLayout(
      "core",
      [here],
      terminals,
      () => {},
      true,
      () => {},
      () => {},
    );
    return null;
  }
  const draw = (): Promise<void> => act(async () => root.render(<Probe now={doc} />));
  await draw();
  const layout = (): Layout => {
    if (seen.got === undefined) throw new Error("the hook did not render");
    return seen.got;
  };
  const key = (id: string): string => {
    const tab = layout().tabs.find((each) => each.id === id);
    if (tab === undefined) throw new Error(`no tab ${id}`);
    return tab.key;
  };
  const land = async (nth = 0): Promise<void> => {
    await act(async () => waiting.splice(nth, 1)[0]?.());
    await draw();
  };
  const start = (run: (on: Layout) => unknown): Promise<void> => act(async () => void run(layout()));
  return { layout, key, land, start };
}

const inView = (layout: Layout) => [layout.active?.id, layout.claimed];
const right = { zone: "right" } as const;

test("a drop with nothing picked since focuses its pane", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  expect(inView(layout())).toEqual(["tbA", "pa"]);
  await land();
  expect(inView(layout())).toEqual(["tbA", "pb"]);
});

test("a tab picked while a dropped terminal is written stays in view with the keyboard (#5568)", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  await start((on) => on.selectTab(key("tbC")));
  await land();
  expect(inView(layout())).toEqual(["tbC", "pc"]);
});

test("a pane picked in the same tab while a dropped terminal is written keeps the keyboard", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  await land();
  await start((on) => on.dropTerminal("t4", { tab: key("tbA"), pane: "pb", ...right }));
  await start((on) => on.focusPane(key("tbA"), "pa"));
  await land();
  expect(inView(layout())).toEqual(["tbA", "pa"]);
});

test("of two drops the later one has the focus, whichever is written last", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  await start((on) => on.dropTerminal("t4", { tab: key("tbA"), pane: "pa", ...right }));
  await land(1);
  await land();
  expect(inView(layout())).toEqual(["tbA", "pc"]);
});

test("a pane moved out to its own tab, and a tab moved to another space, leave a later pick in view", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  await land();
  // "pb" has the focus, so it would take it along.
  await start((on) => on.detachPane?.(key("tbA"), "pb"));
  await start((on) => on.selectTab(key("tbC")));
  await land();
  expect(inView(layout())).toEqual(["tbC", "pc"]);

  const other = layout().tabs.find((tab) => tab.id === "tbD")?.spaceKey ?? "";
  await start((on) => on.moveToSpace(key("tbC"), other, "other"));
  await start((on) => on.selectTab(key("tbA")));
  await land();
  expect(inView(layout())).toEqual(["tbA", "pa"]);
});

test("a tab dropped whole on another one leaves a later pick in view", async () => {
  const { layout, key, land, start } = await mount();
  await start((on) => on.selectTab(key("tbA")));
  await start((on) => on.dropTerminal("t3", { tab: key("tbA"), pane: "pa", ...right }));
  await land();
  await start((on) => on.dropTab(key("tbA"), tabDragItem(key("tbA")), { tab: key("tbC"), pane: "pc", ...right }));
  await start((on) => on.selectTab(key("tbD")));
  await land();
  expect(inView(layout())).toEqual(["tbD", "pd"]);
});
