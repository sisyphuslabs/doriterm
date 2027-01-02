import type { PointerEvent, ReactNode } from "react";
import type { AgentStatus } from "./status.tsx";

export interface WorkspaceTab {
  readonly id: string;
  /** Tells two tabs sharing an id apart as React list items; defaults to id (#5388). */
  readonly instance?: string;
  /** The same visible tab can take a saved id without arriving again. Defaults to id. */
  readonly arrivalKey?: string;
  readonly title: string;
  readonly icon?: ReactNode;
  readonly status?: AgentStatus;
  /** The id of the tab panel it shows (WAI-ARIA tabs: `aria-controls`). */
  readonly controls?: string;
  /** Pinned in front of the others (#1561): drawn as its icon alone, with no close button. */
  readonly pinned?: boolean;
  /** It shows the terminal that leads the others: marked beside its title, and beside its icon while pinned. */
  readonly lead?: boolean;
  /** Its close was taken and waits (#2913): the close button is busy, and turns into a spinner if the wait goes on. */
  readonly closing?: boolean;
}

/** What the strip names a tab by in its callbacks: its instance when two tabs share its id, else its id (#5388). */
export const stripTabId = (tab: Pick<WorkspaceTab, "id" | "instance">): string => tab.instance ?? tab.id;

/** What a tab asks of its strip, by tab id: one object for every tab, the same on every render. */
export interface TabActions {
  readonly select: (id: string) => void;
  readonly close: (id: string) => void;
  readonly rename: (id: string) => void;
  readonly move: (id: string, to: number) => void;
  readonly pin: (id: string, pinned: boolean) => void;
  readonly closeSet: (id: string, which: "right" | "others") => void;
  readonly newTab: () => void;
  readonly pointerDown: (event: PointerEvent<HTMLElement>, id: string, local: number, pinned: boolean) => void;
  readonly touching: () => boolean;
  readonly button: (id: string, element: HTMLButtonElement | null) => void;
  /** Where focus goes as the tab's menu closes; `popup` is that menu's own popup, to tell it from another menu. */
  readonly finalFocus: (id: string, popup: Element | null) => HTMLElement | boolean;
  readonly menuOpenChange: (id: string, open: boolean) => void;
  readonly handOn: () => void;
}

/** Which of the strip's callbacks were given: an item it was not given is not offered. */
export interface TabOffers {
  readonly move: boolean;
  readonly rename: boolean;
  readonly newTab: boolean;
  readonly pin: boolean;
  readonly close: boolean;
  readonly closeSet: boolean;
}

export interface TabItemProps {
  readonly tab: WorkspaceTab;
  /** Its place among all the tabs, which the menu's moves use. */
  readonly index: number;
  /** Its place within its group (pinned or not), which a drag uses. */
  readonly local: number;
  readonly active: boolean;
  /** How far its menu may move it: a move never crosses the last pinned tab (#1561). */
  readonly leftmost: number;
  readonly rightmost: number;
  readonly closesRight: boolean;
  readonly closesOthers: boolean;
  readonly dragging: boolean;
  readonly lifted: boolean;
  /** Drawn before the strip's last change of tabs, so a reorder does not replay its arrival. */
  readonly arrived: boolean;
  readonly offset: number;
  readonly placeClass: string | undefined;
  readonly menuOpen: boolean;
  readonly moveLeftKeys: readonly string[] | undefined;
  readonly moveRightKeys: readonly string[] | undefined;
  readonly offers: TabOffers;
  readonly actions: TabActions;
}
