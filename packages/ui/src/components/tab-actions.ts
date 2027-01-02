import { type PointerEvent, type RefObject, useMemo, useState } from "react";
import { useCommittedRef } from "../lib/use-committed-ref.ts";
import { menuReturnsFocus } from "./menu-focus.ts";
import type { TabActions, TabOffers } from "./workspace-tab.ts";

/** The strip's own callbacks, as TabBar takes them. */
export interface TabCallbacks {
  readonly onSelect?: ((id: string) => void) | undefined;
  readonly onClose?: ((id: string) => void) | undefined;
  readonly onPin?: ((id: string, pinned: boolean) => void) | undefined;
  readonly onCloseSet?: ((id: string, which: "right" | "others") => void) | undefined;
  readonly onNew?: (() => void) | undefined;
  readonly onRename?: ((id: string) => void) | undefined;
  readonly onMove?: ((id: string, to: number) => void) | undefined;
}

interface Drag {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>, id: string, local: number) => void;
}

/** Each group's drag, and whether a touch is held on the strip. */
export interface TabDrags {
  readonly pinnedDrag: Drag;
  readonly restDrag: Drag;
  readonly touching: () => boolean;
}

/** What the strip keeps for its tabs' menus: their buttons, whether an item handed the keyboard on, the open menu. */
export interface TabMenuState {
  readonly buttons: RefObject<Map<string, HTMLButtonElement>>;
  readonly handedOn: RefObject<boolean>;
  readonly setMenuFor: (id: string | null) => void;
}

/**
 * One set of tab callbacks for the life of the strip, each calling the latest props and drag: a new set would draw every
 * tab again on every render of the strip (#2086). Which items a tab offers changes only with which callbacks were given.
 */
export function useTabActions(
  callbacks: TabCallbacks,
  drags: TabDrags,
  menus: TabMenuState,
): { readonly actions: TabActions; readonly offers: TabOffers } {
  const latest = useCommittedRef({ ...callbacks, ...drags });
  const { buttons, handedOn, setMenuFor } = menus;
  const [actions] = useState<TabActions>(() => ({
    select: (id) => latest.current.onSelect?.(id),
    close: (id) => latest.current.onClose?.(id),
    rename: (id) => latest.current.onRename?.(id),
    move: (id, to) => latest.current.onMove?.(id, to),
    pin: (id, pinned) => latest.current.onPin?.(id, pinned),
    closeSet: (id, which) => latest.current.onCloseSet?.(id, which),
    newTab: () => latest.current.onNew?.(),
    pointerDown: (event, id, local, pinned) =>
      (pinned ? latest.current.pinnedDrag : latest.current.restDrag).onPointerDown(event, id, local),
    touching: () => latest.current.touching(),
    button: (id, element) => {
      if (element === null) buttons.current.delete(id);
      else buttons.current.set(id, element);
    },
    // An item that opened a dialog (Rename tab…) has given it the keyboard, and the menu closes a moment later: taking
    // focus back to the tab would lose the name typed meanwhile. What the item chose decides, not who holds the keyboard.
    // Otherwise it decides as a session menu does: whatever took the keyboard while it closed keeps it, New tab's menu
    // or its trigger included (New tab's menu is not modal and closes when it loses the keyboard; #1014, #3805).
    finalFocus: (id, popup) => {
      if (handedOn.current || !menuReturnsFocus(popup)) return false;
      return buttons.current.get(id) ?? true;
    },
    menuOpenChange: (id, open) => {
      if (open) handedOn.current = false;
      setMenuFor(open ? id : null);
    },
    handOn: () => {
      handedOn.current = true;
    },
  }));
  // Keyed on which callbacks were given, not on the callbacks: a shell that passes a fresh one each render must not draw
  // every tab again.
  const move = callbacks.onMove !== undefined;
  const rename = callbacks.onRename !== undefined;
  const newTab = callbacks.onNew !== undefined;
  const pin = callbacks.onPin !== undefined;
  const close = callbacks.onClose !== undefined;
  const closeSet = callbacks.onCloseSet !== undefined;
  const offers = useMemo<TabOffers>(
    () => ({ move, rename, newTab, pin, close, closeSet }),
    [move, rename, newTab, pin, close, closeSet],
  );
  return { actions, offers };
}
