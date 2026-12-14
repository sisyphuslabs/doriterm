import { describe, expect, test } from "bun:test";
import { actionFor } from "../keys/actions.ts";
import { availableActions, type Shell } from "./shell-actions.ts";
import { desktopActions, phoneActions } from "./use-app-actions.ts";
import type { LayoutTab } from "./layout-model.ts";
import { layout, noop, spaces, tab, terminal } from "./shell-actions.fixture.ts";

const handlers = {
  desktop: desktopActions(
    {
      terminals: [terminal("t1"), terminal("t2")],
      layout,
      ...spaces(),
      onNew: noop,
      onNewSpace: noop,
      onSplit: noop,
      onCloseTab: noop,
      onClosePane: noop,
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
  ),
  phone: phoneActions(
    noop,
    noop,
    () => true,
    () => true,
  ),
} satisfies Record<Shell, (action: string) => boolean>;

describe("every palette row runs something", () => {
  test.each(["desktop", "phone"] as const)("%s: its handler takes every app action its palette lists", (shell) => {
    const unhandled = availableActions(shell, true)
      .map((action) => action.id)
      .filter((id) => actionFor(id)?.scope === "app" && !handlers[shell](id));
    expect(unhandled).toEqual([]);
  });

  test.each(["desktop", "phone"] as const)(
    "%s: every other row is a terminal action, which the focused terminal takes",
    (shell) => {
      const others = availableActions(shell, true)
        .map((action) => action.id)
        .filter((id) => actionFor(id)?.scope !== "app");
      expect(others).toEqual(["terminal.search"]);
    },
  );
});

const plusIds = (browser: boolean) =>
  availableActions("desktop", true, null, undefined, false, browser)
    .slice(0, 3)
    .map(({ id }) => id);

test("the desktop palette leads with what the tab strip's + opens, in its order: a terminal, a file, a browser (#3201)", () => {
  expect(plusIds(true)).toEqual(["tab.new", "app.open_file", "app.open_browser"]);
  expect(plusIds(false)).not.toContain("app.open_browser");
  expect(handlers.desktop("app.open_browser")).toBe(true);
});

const sessionRows = (shell: Shell, inView: boolean) =>
  availableActions(shell, inView).filter(({ id }) => id.startsWith("session."));

const moves = (active: string) =>
  availableActions("desktop", true, null, { keys: ["t1", "t2"], active })
    .map(({ id }) => id)
    .filter((id) => id.startsWith("tab.move:"));

const stripTab = (key: string): LayoutTab => ({
  key,
  id: key,
  space: "s",
  spaceKey: "space:s",
  machine: null,
  name: "",
  root: { children: [], id: key, type: "row" },
  panes: [],
  readOnly: null,
  pinned: false,
  transient: false,
});

describe("moving a tab", () => {
  test("the palette offers only the moves the active tab can make", () => {
    expect(moves("t1")).toEqual(["tab.move:right"]);
    expect(moves("t2")).toEqual(["tab.move:left"]);
  });

  test("a key moves the focused tab, else the active one, one place, and leaves the key at an end", () => {
    const calls: [string, number][] = [];
    const handler = (focused: string | null) =>
      desktopActions(
        {
          terminals: [terminal("t1"), terminal("t2"), terminal("t3")],
          layout: {
            ...layout,
            tabs: ["t1", "t2", "t3"].map(stripTab),
            active: stripTab("t1"),
            moveTab: (key, to) => calls.push([key, to]),
          },
          ...spaces(),
          onNew: noop,
          onNewSpace: () => undefined,
          onSplit: noop,
          onCloseTab: noop,
          onClosePane: noop,
          onRenameTab: noop,
          onToggleSidebar: noop,
          onFocusSidebar: noop,
          onFilterSidebar: noop,
          onSession: () => true,
          onDictate: () => true,
          onOpenFile: () => false,
          onOpenFiles: () => false,
          onOpenBrowser: () => false,
          focusedTab: () => focused,
        },
        noop,
      );
    expect(handler(null)("tab.move:right")).toBe(true);
    expect(handler("t2")("tab.move:left")).toBe(true);
    expect(handler(null)("tab.move:left")).toBe(false);
    expect(handler("t3")("tab.move:right")).toBe(false);
    expect(calls).toEqual([
      ["t1", 1],
      ["t2", 0],
    ]);
  });
});

describe("session actions", () => {
  test.each(["desktop", "phone"] as const)(
    "%s: rename and end are listed, ready to run, with a session in view",
    (shell) => {
      expect(sessionRows(shell, true)).toEqual([{ id: "session.rename" }, { id: "session.end" }]);
    },
  );

  test.each(["desktop", "phone"] as const)("%s: with no session in view they are left out, not disabled", (shell) => {
    expect(sessionRows(shell, false)).toEqual([]);
  });
});

describe("space rename (#395)", () => {
  test.each(["desktop", "phone"] as const)(
    "%s: Rename space is a palette row with a session in view, and left out without",
    (shell) => {
      const rename = (inView: boolean) => availableActions(shell, inView).filter(({ id }) => id === "space.rename");
      expect(rename(true)).toEqual([{ id: "space.rename" }]);
      expect(rename(false)).toEqual([]);
    },
  );

  test("a layout that takes no edits lists Rename space as unavailable, with why (#404)", () => {
    const listed = availableActions("desktop", true, "the machine is offline").find(({ id }) => id === "space.rename");
    expect(listed).toEqual({ id: "space.rename", unavailable: "the machine is offline" });
  });
});

const dictateDesktop = (onDictate: () => boolean) =>
  desktopActions(
    {
      terminals: [],
      layout,
      ...spaces(),
      onNew: noop,
      onNewSpace: () => undefined,
      onSplit: noop,
      onCloseTab: noop,
      onClosePane: noop,
      onRenameTab: noop,
      onToggleSidebar: noop,
      onFocusSidebar: noop,
      onFilterSidebar: noop,
      onSession: () => true,
      onDictate,
      onOpenFile: () => false,
      onOpenFiles: () => false,
      onOpenBrowser: () => false,
    },
    noop,
  );

describe("dictation (#194)", () => {
  test.each(["desktop", "phone"] as const)(
    "%s: Dictate is a palette row with a session in view, and left out without",
    (shell) => {
      const dictate = (inView: boolean) => availableActions(shell, inView).filter(({ id }) => id === "voice.dictate");
      expect(dictate(true)).toEqual([{ id: "voice.dictate" }]);
      expect(dictate(false)).toEqual([]);
    },
  );

  test("the row and a bound key run the shell's dictation, and leave the key alone when it has none", () => {
    const runs: string[] = [];
    expect(dictateDesktop(() => (runs.push("desktop"), true))("voice.dictate")).toBe(true);
    expect(dictateDesktop(() => false)("voice.dictate")).toBe(false);
    expect(
      phoneActions(
        noop,
        noop,
        () => true,
        () => (runs.push("phone"), true),
      )("voice.dictate"),
    ).toBe(true);
    expect(
      phoneActions(
        noop,
        noop,
        () => true,
        () => false,
      )("voice.dictate"),
    ).toBe(false);
    expect(runs).toEqual(["desktop", "phone"]);
  });
});

const spaceHandler = (spaceKeys: readonly string[], active: string | null, calls: string[]) =>
  desktopActions(
    {
      terminals: [],
      layout: active === null ? { ...layout, active: null } : { ...layout, active: { ...tab, spaceKey: active } },
      spaceKeys,
      onSelectSpace: (key) => calls.push(key),
      onNew: noop,
      onNewSpace: () => undefined,
      onSplit: noop,
      onCloseTab: noop,
      onClosePane: noop,
      onRenameTab: noop,
      onToggleSidebar: noop,
      onFocusSidebar: noop,
      onFilterSidebar: noop,
      onSession: () => true,
      onDictate: () => false,
      onOpenFile: () => false,
      onOpenFiles: () => false,
      onOpenBrowser: () => false,
    },
    noop,
  );

describe("space keys, as herdr-app binds them", () => {
  const three = ["space:s1", "space:s2", "space:s3"];

  test("a number chord shows that place in the sidebar, and one with no space there leaves the key alone", () => {
    const calls: string[] = [];
    const run = (action: string, active: string | null = "space:s1") => spaceHandler(three, active, calls)(action);
    expect(run("space.select:2")).toBe(true);
    expect(run("space.select:9")).toBe(false);
    expect(run("space.select:1")).toBe(false);
    expect(calls).toEqual(["space:s2"]);
  });

  test("next and previous step in sidebar order and wrap at either end", () => {
    const calls: string[] = [];
    const at = (active: string, action: string) => spaceHandler(three, active, calls)(action);
    expect(at("space:s3", "space.next")).toBe(true);
    expect(at("space:s1", "space.prev")).toBe(true);
    expect(at("space:s2", "space.next")).toBe(true);
    expect(at("space:s2", "space.prev")).toBe(true);
    expect(calls).toEqual(["space:s1", "space:s3", "space:s3", "space:s1"]);
  });

  test("with no space at all they are left to the terminal", () => {
    const calls: string[] = [];
    expect(spaceHandler([], null, calls)("space.select:1")).toBe(false);
    expect(spaceHandler([], null, calls)("space.next")).toBe(false);
    expect(spaceHandler([], null, calls)("space.prev")).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("a layout that takes no edits", () => {
  test("lists New tab, Rename tab and Rename space as unavailable, with why, so none is offered and then refused", () => {
    const why = "The layout cannot take changes now: the machine is offline";
    for (const shell of ["desktop", "phone"] as const) {
      const blocked = availableActions(shell, true, why).filter(({ id }) =>
        ["tab.new", "tab.rename", "space.rename"].includes(id),
      );
      expect(blocked.map(({ id }) => id)).toContain("tab.new");
      expect(blocked.filter(({ unavailable }) => unavailable !== why)).toEqual([]);
    }
  });
});
