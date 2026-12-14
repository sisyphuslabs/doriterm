import type { HcConnection } from "@doriface/client";
import { describe, expect, test } from "bun:test";
import { DEFAULT_INSPECTOR, inspectorAddress } from "@doriface/protocol/panels";
import { renderToStaticMarkup } from "react-dom/server";
import { InspectorColumn } from "./inspector-column.tsx";
import { InspectorDrawer } from "./inspector-drawer.tsx";
import { inspectorTabs, registerInspectorTab, type InspectorTabSpec } from "./inspector-registry.ts";
import type { Inspector } from "./use-inspector.ts";

const changes: InspectorTabSpec = { id: "changes", label: "Changes", render: (ctx) => <p>changes of {ctx.folder}</p> };
const files: InspectorTabSpec = { id: "files", label: "Files", render: (ctx) => <p>files of {ctx.folder}</p> };

const inspector: Inspector = {
  tabs: [files, changes],
  tab: changes,
  readOnly: null,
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
    registerInspectorTab(changes);
    registerInspectorTab(files);
    expect(inspectorTabs(["files", "changes", "worktrees"]).map((tab) => tab.id)).toEqual(["files", "changes"]);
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
