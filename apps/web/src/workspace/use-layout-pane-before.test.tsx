import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonObject, Terminal } from "@doriface/protocol";
import { addTab, editTab, removePane, terminalBlock } from "@doriface/protocol/layout";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MachineLayout } from "../layout/use-layout-docs.ts";
import type { Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";

// A pane that goes gives the focus to the pane used before it, whatever took it away (#5545).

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

const without = (doc: JsonObject | null, pane: string): JsonObject | null =>
  doc === null ? null : editTab(doc, "tb", (tree) => removePane(tree, pane) ?? tree);

/** One tab of panes p1 to p4, with p2 and then p3 focused. `linkUp` false refuses each edit, as a dropped link does. */
async function mount() {
  const children = ["1", "2", "3", "4"].map((n) => terminalBlock(`p${n}`, `t${n}`));
  const tab = { id: "tb", name: "tb", root: { id: "row", type: "row", children } };
  let doc: JsonObject | null = addTab(null, { id: "spc", folder: "" }, tab);
  const seen: { got?: Layout } = {};
  const terminals = ["t1", "t2", "t3", "t4"].map(terminal);
  function Probe({ now, linkUp }: { readonly now: JsonObject | null; readonly linkUp: boolean }) {
    const here: MachineLayout = {
      machine: null,
      machineId: null,
      coreId: "id-here",
      doc: now,
      loaded: true,
      readOnly: null,
      edit: (change) => {
        if (!linkUp) return Promise.reject(new Error("the link dropped"));
        const next = change(doc);
        if (next !== null) doc = next;
        return Promise.resolve(next !== null);
      },
    };
    seen.got = useLayout(
      "core",
      [here],
      terminals,
      () => {},
      linkUp,
      () => {},
      () => {},
    );
    return null;
  }
  const draw = (linkUp = true): Promise<void> => act(async () => root.render(<Probe now={doc} linkUp={linkUp} />));
  const layout = (): Layout => {
    if (seen.got === undefined) throw new Error("the hook did not render");
    return seen.got;
  };
  const start = (run: (on: Layout) => unknown): Promise<void> => act(async () => void run(layout()));
  const elsewhere = async (pane: string): Promise<void> => {
    doc = without(doc, pane);
    await draw();
  };
  await draw();
  const key = layout().active?.key ?? "";
  await start((on) => on.focusPane(key, "p2"));
  await start((on) => on.focusPane(key, "p3"));
  expect(layout().focused?.id).toBe("p3");
  return { layout, start, draw, elsewhere };
}

const standing = (layout: Layout) => [layout.active?.panes.map((pane) => pane.id).join(" "), layout.focused?.id];

test("a pane closed here gives the focus to the pane used before it", async () => {
  const { layout, start, draw } = await mount();
  await start((on) => on.dropPane("t3"));
  await draw();
  expect(standing(layout())).toEqual(["p1 p2 p4", "p2"]);
});

test("a pane closed on another device gives the focus to the pane used before it", async () => {
  const { layout, elsewhere } = await mount();
  await elsewhere("p3");
  expect(standing(layout())).toEqual(["p1 p2 p4", "p2"]);
});

test("a pane whose close the link dropped under, and that goes once it is back, gives the focus to the pane used before it", async () => {
  const { layout, start, draw } = await mount();
  await draw(false);
  await start((on) => on.dropPane("t3"));
  expect(standing(layout())).toEqual(["p1 p2 p3 p4", "p3"]);
  await draw();
  await draw();
  expect(standing(layout())).toEqual(["p1 p2 p4", "p2"]);
});

test("two panes closed at once give the focus to the pane used before both", async () => {
  const { layout, start, draw } = await mount();
  await start((on) => on.focusPane(on.active?.key ?? "", "p4"));
  await start((on) => {
    on.dropPane("t4");
    on.dropPane("t3");
  });
  await draw();
  expect(standing(layout())).toEqual(["p1 p2", "p2"]);
});

test("a pane closed before its pick is drawn gives the focus to the pane used before it", async () => {
  const { layout, start, draw } = await mount();
  const key = layout().active?.key ?? "";
  await start((on) => on.focusPane(key, "p2"));
  await start((on) => {
    on.focusPane(key, "p3");
    on.dropPane("t3");
  });
  await draw();
  expect(standing(layout())).toEqual(["p1 p2 p4", "p2"]);
});

test("after a close on another device, a dragged tab and a pane moved out go by the pane that has the focus now", async () => {
  const { layout, start, elsewhere, draw } = await mount();
  await elsewhere("p3");
  const key = layout().active?.key ?? "";
  expect(layout().focusedTerminalOf?.(key)).toBe("t2");
  // p2 has the focus, so the focus goes with it into its own tab.
  await start((on) => on.detachPane?.(key, "p2"));
  await draw();
  expect(layout().active?.key).not.toBe(key);
  expect(layout().focused?.address).toBe("t2");
});
