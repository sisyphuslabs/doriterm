import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { JsonObject } from "@doriface/protocol";
import { docSpaces, tabsOf } from "@doriface/protocol/layout";
import { spaceKey } from "../layout/view.ts";
import { act, createElement, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { EmptySpace } from "./empty-space.tsx";
import { LayoutUnread } from "./layout-unread.tsx";
import type { ListedSpace } from "./model.ts";
import { SpaceCloseContext } from "./space-close-context.ts";
import type { Layout } from "./use-layout.ts";
import { useLayout } from "./use-layout.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-layout-replay.test.tsx.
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

const pane = (id: string, terminal: string): JsonObject => ({ id, type: "block", content: { terminal } });
const tab = (id: string, terminal: string): JsonObject => ({
  id,
  name: "",
  root: { id, type: "row", children: [pane(`p-${id}`, terminal)] },
});
const DOC: JsonObject = {
  spaces: [
    { folder: "", id: "spc-a", name: "alpha", tabs: [tab("tb-a", "t1")] },
    { folder: "/home/me", id: "spc-b", name: "", tabs: [] },
  ],
};

const quiet = (): void => undefined;

interface Page {
  readonly layout: () => Layout;
  readonly doc: () => JsonObject | null;
  readonly writes: () => number;
  readonly update: (change: (doc: JsonObject) => JsonObject) => void;
}

async function openPage(readOnly: string | null = null): Promise<Page> {
  const store = { doc: DOC as JsonObject | null, writes: 0 };
  let got: Layout | undefined;
  let draw: (() => void) | undefined;
  function Probe(): null {
    const [tick, setTick] = useState(0);
    draw = () => setTick((n) => n + 1);
    const layouts = useMemo((): readonly MachineLayout[] => {
      const layout: MachineLayout = {
        machine: null,
        machineId: null,
        coreId: "core",
        doc: store.doc,
        loaded: true,
        readOnly,
        edit: (change) => {
          const next = change(store.doc);
          if (next === null) return Promise.resolve(false);
          store.doc = next;
          store.writes += 1;
          draw?.();
          return Promise.resolve(true);
        },
      };
      return [layout];
    }, [tick]);
    got = useLayout("core", layouts, [], quiet, true, quiet, quiet);
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  return {
    layout: () => {
      if (got === undefined) throw new Error("the hook did not render");
      return got;
    },
    doc: () => store.doc,
    writes: () => store.writes,
    update: (change) => {
      store.doc = change(store.doc ?? {});
      draw?.();
    },
  };
}

describe("an empty space on the desktop (#5378)", () => {
  test("a click selects it with no tab, and a new tab lands in it and is shown", async () => {
    const page = await openPage();
    const empty = spaceKey(null, "spc-b");
    expect(page.layout().selectedSpace).toBe(spaceKey(null, "spc-a"));

    await act(async () => page.layout().selectSpace(empty));

    expect(page.layout().selectedSpace).toBe(empty);
    expect(page.layout().active).toBeNull();
    expect(page.layout().shown).toEqual([]);

    await act(async () => page.layout().openTerminal("t2", false, page.layout().selectedSpace ?? undefined, true));

    const spaces = docSpaces(page.doc() ?? {});
    expect(spaces.map((each) => [each.id, each.tabs.length])).toEqual([
      ["spc-a", 1],
      ["spc-b", 1],
    ]);
    const added = spaces[1]?.tabs[0] ?? "";
    expect(tabsOf(page.doc() ?? {}).find((each) => each.id === added)).toBeDefined();
    expect(page.layout().active?.spaceKey).toBe(empty);
    expect(page.layout().active?.id).toBe(added);
    expect(page.layout().shown.map((each) => each.id)).toEqual([added]);
    expect(page.layout().focused?.address).toBe("t2");
  });

  test("in a layout that takes no edits a new tab is kept on this screen and shown, with nothing written", async () => {
    const page = await openPage(
      "this layout has a space field is not text, which this version of Doriterm cannot edit",
    );
    expect(page.layout().selectedSpace).toBe(spaceKey(null, "spc-a"));

    await act(async () => page.layout().openTerminal("t2", false, page.layout().selectedSpace ?? undefined, true));

    expect(page.writes()).toBe(0);
    expect(page.layout().active?.panes.map((each) => each.address)).toEqual(["t2"]);
    expect(page.layout().shown).toHaveLength(1);
    expect(page.layout().focused?.address).toBe("t2");
  });

  test("another device moving the tab in view takes the selected space with it, nothing left of the old space", async () => {
    const page = await openPage();
    await act(async () => page.layout().selectTab("tb-a"));
    expect(page.layout().selectedSpace).toBe(spaceKey(null, "spc-a"));

    await act(async () =>
      page.update(() => ({
        spaces: [
          { folder: "", id: "spc-a", name: "alpha", tabs: [] },
          { folder: "/home/me", id: "spc-b", name: "", tabs: [tab("tb-a", "t1")] },
        ],
      })),
    );

    expect(page.layout().active?.key).toBe("tb-a");
    expect(page.layout().selectedSpace).toBe(spaceKey(null, "spc-b"));
    expect(page.layout().shown.map((each) => each.key)).toEqual(["tb-a"]);
  });
});

const listed: ListedSpace = {
  id: "space:m/sp-empty",
  name: "qkim",
  tabs: 0,
  addresses: [],
  tabPanes: [],
  tabNames: [],
  tabPins: [],
  dir: "/home/me",
};

describe("the empty space's screen (#5378)", () => {
  test("offers New tab here and Close space, and says why when the layout takes no edits", () => {
    const open = renderToStaticMarkup(<EmptySpace space={listed} onNew={() => undefined} />);
    expect(open).toContain("Nothing is running in qkim");
    expect(open).toContain("New tab here");
    expect(open).toContain("Close space");
    expect(open).not.toMatch(/\sdisabled=""/);
    const refused = renderToStaticMarkup(
      <SpaceCloseContext
        value={{
          ask: () => undefined,
          refusal: () => "The layout cannot take changes now: the layout is loading",
          waiting: () => null,
        }}
      >
        <EmptySpace space={listed} onNew={() => undefined} />
      </SpaceCloseContext>,
    );
    expect(refused).toContain("The layout cannot take changes now");
    expect(refused.match(/\sdisabled=""/g)).toHaveLength(2);
  });

  test("a machine whose layout cannot be read is named with why, once, in the empty workspace", () => {
    const unread = [{ machine: "compute-q-tokyo", reason: "a tab field is not text" }];
    const whole = renderToStaticMarkup(<LayoutUnread unread={unread} standalone />);
    expect(whole).toContain("Could not read the tabs on compute-q-tokyo");
    expect(whole).toContain("a tab field is not text");
    expect(whole.match(/Could not read the tabs on compute-q-tokyo/g)).toHaveLength(1);
  });
});
