import { describe, expect, test } from "bun:test";
import type { LayoutPane } from "./layout-model.ts";
import { layout, noop, pane, spaces, tab } from "./shell-actions.fixture.ts";
import { desktopActions, neighbour, shouldSelect, takesTextSizeKey } from "./use-app-actions.ts";

/** What the tab.close key closed with `focused` focused in a tab of `panes`: the tab, a terminal's pane, or a panel. */
function closedBy(focused: LayoutPane, panes: readonly LayoutPane[]): string[] {
  const closed: string[] = [];
  const active = { ...tab, panes };
  const handler = desktopActions(
    {
      terminals: [],
      layout: {
        ...layout,
        active,
        focused,
        closePanel: (key, id) => (closed.push(`panel ${key}/${id}`), Promise.resolve()),
      },
      ...spaces(),
      onNew: noop,
      onNewSpace: noop,
      onSplit: noop,
      onCloseTab: (key) => closed.push(`tab ${key}`),
      onClosePane: (address) => closed.push(`pane ${address}`),
      onRenameTab: noop,
      onToggleSidebar: noop,
      onFocusSidebar: noop,
      onFilterSidebar: noop,
      onSession: () => true,
      onDictate: () => true,
      onOpenFile: () => true,
      onOpenFiles: () => true,
      onOpenBrowser: () => true,
    },
    noop,
  );
  expect(handler("tab.close")).toBe(true);
  return closed;
}

describe("the tab.close key (Cmd+W) closes what has the keyboard (#3419)", () => {
  const files: LayoutPane = { id: "p2", address: null, mod: "doriterm.files", props: null };
  const browser: LayoutPane = { id: "p3", address: null, mod: "doriterm.browser", props: null };

  test("a focused Files or browser pane beside a terminal closes alone, and the terminal stays", () => {
    expect(closedBy(files, [pane, files])).toEqual(["panel tb1/p2"]);
    expect(closedBy(browser, [pane, files, browser])).toEqual(["panel tb1/p3"]);
  });

  test("a focused terminal closes its tab, as before", () => {
    expect(closedBy(pane, [pane, files])).toEqual(["tab tb1"]);
  });

  test("a panel alone in its tab closes the tab", () => {
    expect(closedBy(browser, [browser])).toEqual(["tab tb1"]);
  });
});

describe("takesTextSizeKey", () => {
  test("a browser keeps the text-size keys for its own zoom; the workspace and Settings take them in their handler", () => {
    expect(takesTextSizeKey(false)).toBe(false);
  });

  test("the desktop window never zooms, so its fallback steps the text on every screen (#388)", () => {
    expect(takesTextSizeKey(true)).toBe(true);
  });
});

describe("neighbour", () => {
  test("steps through the list and wraps", () => {
    expect(neighbour(["t1", "t2", "t3"], "t3", 1)).toBe("t1");
    expect(neighbour(["t1", "t2", "t3"], "t1", -1)).toBe("t3");
  });

  test("is null when the only target is the current one, so the key is not swallowed", () => {
    expect(neighbour(["t1"], "t1", 1)).toBeNull();
    expect(neighbour([], null, 1)).toBeNull();
  });
});

describe("shouldSelect", () => {
  test("selecting the tab already active is not an action, so the key reaches the terminal", () => {
    expect(shouldSelect("t1", "t1")).toBe(false);
    expect(shouldSelect(null, "t1")).toBe(false);
    expect(shouldSelect("t2", "t1")).toBe(true);
    expect(shouldSelect("t1", null)).toBe(true);
  });

  test("a false answer does not claim the address is null", () => {
    const address: string | null = ["t1"][0] ?? null;
    if (!shouldSelect(address, "t1")) expect(address?.length).toBe(2);
  });
});
