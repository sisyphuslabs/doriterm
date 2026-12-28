import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { HcConnection } from "@doriface/client";
import { describe, expect, test } from "bun:test";
import { DEFAULT_INSPECTOR, inspectorAddress } from "@doriface/protocol/panels";
import { renderToStaticMarkup } from "react-dom/server";
import { InspectorColumn } from "./inspector-column.tsx";
import { InspectorDrawer } from "./inspector-drawer.tsx";
import { inspectorTabs, registerInspectorTab, type InspectorTabSpec } from "./inspector-registry.ts";
import { runAction } from "../keys/dispatcher.ts";
import { LAYOUT_LOADING, type MachineLayout } from "../workspace/use-layout-docs.ts";
import { type Inspector, TOGGLE_INSPECTOR, useInspector } from "./use-inspector.ts";

const changes: InspectorTabSpec = { id: "changes", label: "Changes", render: (ctx) => <p>changes of {ctx.folder}</p> };
const files: InspectorTabSpec = { id: "files", label: "Files", render: (ctx) => <p>files of {ctx.folder}</p> };
const worktrees: InspectorTabSpec = { id: "worktrees", label: "Worktrees", render: () => null };

const inspector: Inspector = {
  tabs: [files, changes],
  tab: changes,
  readOnly: null,
  waiting: null,
  refused: () => false,
  toggle: () => undefined,
  close: () => undefined,
  show: () => undefined,
  context: {
    address: inspectorAddress("local", "spc1"),
    machine: "local",
    space: "spc1",
    connection: {} as unknown as HcConnection,
    folder: "~/website",
    state: { ...DEFAULT_INSPECTOR, open: true, tab: "changes" },
    setState: () => Promise.resolve(),
    openPanel: () => Promise.resolve(),
  },
};

describe("the inspector column (#3130)", () => {
  test("registered tabs come back in the design's order, whatever order they registered in", () => {
    // All three: another test file may have loaded the desktop shell, which registers its own for the whole run.
    registerInspectorTab(worktrees);
    registerInspectorTab(changes);
    registerInspectorTab(files);
    const order = ["files", "changes", "worktrees"] as const;
    expect(inspectorTabs(order).map((tab) => tab.id)).toEqual([...order]);
  });

  test("draws its tabs and only the selected tab's body", () => {
    const html = renderToStaticMarkup(<InspectorColumn inspector={inspector} />);
    expect(html).toContain('aria-label="Inspector"');
    expect([...html.matchAll(/role="tab"[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual(["Files", "Changes"]);
    expect(html).toContain("changes of ~/website");
    expect(html).not.toContain("files of");
    expect(html).not.toContain('aria-label="Close inspector"');

    const drawerHtml = renderToStaticMarkup(<InspectorColumn inspector={inspector} drawer onClose={() => undefined} />);
    expect(drawerHtml).toContain('aria-label="Close inspector"');
  });

  test("the drawer's scrim is no second Close inspector button: hidden from assistive tech and out of the Tab order", () => {
    const html = renderToStaticMarkup(<InspectorDrawer inspector={inspector} onClose={() => undefined} />);
    expect(html.match(/aria-label="Close inspector"/g)).toHaveLength(1);
    expect(html).toMatch(/<button type="button" aria-hidden="true" tabindex="-1"/);
  });
});

function Screen({ machine, transient = false }: { readonly machine: MachineLayout; readonly transient?: boolean }) {
  const view = useInspector({
    connection: inspector.context.connection,
    folder: null,
    layout: {
      active: {
        key: "t1",
        id: "t1",
        name: "one",
        space: "sp1",
        spaceKey: "sp1",
        machine: null,
        root: { id: "root", type: "row", children: [] },
        panes: [],
        pinned: false,
        readOnly: null,
        transient,
      },
      layoutOf: () => machine,
      openPanel: inspector.context.openPanel,
    },
  });
  return view === null ? "hidden" : (view.readOnly ?? "ready");
}

test("the inspector shortcut and toolbar agree while the UI editor becomes available", async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const element = document.createElement("div");
  const root = createRoot(element);
  registerInspectorTab(files);
  const loading: MachineLayout = {
    machine: null,
    machineId: null,
    doc: null,
    loaded: true,
    readOnly: null,
    edit: () => Promise.resolve(true),
  };
  let writes = 0;
  const editable = {
    ...loading,
    editUi: () => {
      writes++;
      return Promise.resolve(true);
    },
  };
  try {
    await act(async () => root.render(<Screen machine={loading} />));
    expect(element.textContent).toBe(LAYOUT_LOADING);
    expect(runAction(TOGGLE_INSPECTOR)).toBe(false);
    await act(async () => root.render(<Screen machine={editable} />));
    expect(element.textContent).toBe("ready");
    expect(runAction(TOGGLE_INSPECTOR)).toBe(true);
    await act(async () => root.render(<Screen machine={{ ...editable, readOnly: "offline" }} />));
    expect(element.textContent).toBe("offline");
    expect(runAction(TOGGLE_INSPECTOR)).toBe(false);
    await act(async () => root.render(<Screen machine={editable} transient />));
    expect(element.textContent).toBe("hidden");
    expect(runAction(TOGGLE_INSPECTOR)).toBe(false);
    expect(writes).toBe(1);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  }
});
