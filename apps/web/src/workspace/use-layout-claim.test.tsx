import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonObject, Terminal } from "@doriface/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { newTabWrite, terminalRow } from "../layout/pane-writes.ts";
import { type Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

// A late split, one whose start answered after the person picked another tab, places its pane in its own tab without
// showing it (#1539). It must not claim the keyboard for that pane either: the tab in view keeps the claim (#3970).

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-tab-opening.test.tsx.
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

// Two tabs in one space: A holds t1 in pane pa, B holds t2 in pane pb.
const space = { id: "spc1", folder: "" };
const withA = newTabWrite(null, "t1", { id: "tbA", name: "A", root: terminalRow("tbA", "pa", "t1") }, space, null).doc;
const twoTabs = newTabWrite(withA, "t2", { id: "tbB", name: "B", root: terminalRow("tbB", "pb", "t2") }, space, null)
  .doc as JsonObject;

const here: MachineLayout = {
  machine: null,
  machineId: null,
  coreId: "id-here",
  doc: twoTabs,
  loaded: true,
  readOnly: null,
  // The write is held, as a start that has not answered yet: only the view and the claim are under test.
  edit: () => new Promise<boolean>(() => {}),
};
const terminals = [terminal("t1"), terminal("t2"), terminal("t3")];

function Probe({ seen }: { readonly seen: { got?: Layout } }) {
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

async function mount(): Promise<{ readonly now: () => Layout }> {
  const seen: { got?: Layout } = {};
  await act(async () => root.render(<Probe seen={seen} />));
  const now = (): Layout => {
    if (seen.got === undefined) throw new Error("the hook did not render");
    return seen.got;
  };
  return { now };
}

const tabNamed = (layout: Layout, id: string): string => {
  const tab = layout.tabs.find((each) => each.id === id);
  if (tab === undefined) throw new Error(`no tab ${id}`);
  return tab.key;
};

test("a late split behind the picked tab leaves the keyboard's claim with the tab in view (#3970)", async () => {
  const { now } = await mount();
  const a = tabNamed(now(), "tbA");
  const b = tabNamed(now(), "tbB");
  await act(async () => now().selectTab(b));
  expect(now().active?.key).toBe(b);
  expect(now().claimed).toBe("pb");

  // The split asked in A while it was in view answers now, with B picked meanwhile.
  await act(async () => now().split("row", "t3", { tab: a, pane: "pa" }, "late"));

  expect(now().active?.key).toBe(b);
  expect(now().claimed).toBe("pb");
});

test("a split in the tab in view still claims its new pane", async () => {
  const { now } = await mount();
  const a = tabNamed(now(), "tbA");
  await act(async () => now().selectTab(a));
  await act(async () => now().split("row", "t3", { tab: a, pane: "pa" }, "fresh"));
  expect(now().active?.key).toBe(a);
  expect(now().claimed).toBe("fresh");
});
