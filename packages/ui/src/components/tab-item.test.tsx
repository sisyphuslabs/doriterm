import { describe, expect, test } from "bun:test";
import type { MouseEvent, ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { type TabActions, type TabItemProps, type TabOffers, type WorkspaceTab } from "./workspace-tab.ts";
import { TabItem } from "./tab-item.tsx";

const OFFERS: TabOffers = { move: false, rename: true, newTab: true, pin: true, close: true, closeSet: true };

/** Actions that record each close, the one call these tests read. */
function recording(closed: string[]): TabActions {
  return {
    select: () => {},
    close: (id) => void closed.push(id),
    rename: () => {},
    move: () => {},
    pin: () => {},
    closeSet: () => {},
    newTab: () => {},
    pointerDown: () => {},
    touching: () => false,
    button: () => {},
    finalFocus: () => true,
    menuOpenChange: () => {},
    handOn: () => {},
  };
}

const props = (tab: WorkspaceTab, active: boolean, actions: TabActions): TabItemProps => ({
  tab,
  index: 0,
  local: 0,
  active,
  leftmost: 0,
  rightmost: 0,
  closesRight: false,
  closesOthers: false,
  dragging: false,
  lifted: false,
  arrived: true,
  offset: 0,
  placeClass: undefined,
  menuOpen: false,
  moveLeftKeys: undefined,
  moveRightKeys: undefined,
  offers: OFFERS,
  actions,
});

interface TabRoot {
  readonly onMouseDown?: (event: MouseEvent<HTMLElement>) => void;
  readonly onAuxClick?: (event: MouseEvent<HTMLElement>) => void;
}

/**
 * The tab's own element, as its strip draws it: without a Move offer there is no menu around it. TabItem holds hooks,
 * so it is called inside a render (a server render: its handlers are read, not run).
 */
const rootOf = (item: TabItemProps): TabRoot => {
  let root: TabRoot | undefined;
  function Probe(): null {
    root = (TabItem.type(item) as ReactElement<TabRoot>).props;
    return null;
  }
  renderToString(<Probe />);
  if (root === undefined) throw new Error("the tab was not drawn");
  return root;
};

/** A mouse event with the given button, and whether its default was prevented. */
function press(button: number): { readonly event: MouseEvent<HTMLElement>; readonly prevented: () => boolean } {
  let prevented = false;
  const event = { button, preventDefault: () => void (prevented = true) } as MouseEvent<HTMLElement>;
  return { event, prevented: () => prevented };
}

describe("a middle click on a tab", () => {
  test("closes an unpinned tab through its close action, active or not, without autoscroll or paste", () => {
    const closed: string[] = [];
    for (const active of [true, false]) {
      const root = rootOf(props({ id: active ? "a" : "b", title: "shell" }, active, recording(closed)));
      const down = press(1);
      root.onMouseDown?.(down.event);
      expect(down.prevented()).toBe(true);
      const aux = press(1);
      root.onAuxClick?.(aux.event);
      expect(aux.prevented()).toBe(true);
    }
    expect(closed).toEqual(["a", "b"]);
  });

  test("leaves a pinned tab open, and another button closes nothing", () => {
    const closed: string[] = [];
    const pinned = rootOf(props({ id: "p", title: "pinned", pinned: true }, false, recording(closed)));
    pinned.onAuxClick?.(press(1).event);
    const right = rootOf(props({ id: "r", title: "shell" }, false, recording(closed)));
    right.onAuxClick?.(press(2).event);
    expect(closed).toEqual([]);
  });
});
