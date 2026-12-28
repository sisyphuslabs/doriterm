import { ArrowLeft, ArrowRight, ArrowRightToLine, CopyX, Pencil, Pin, PinOff, Plus, X } from "lucide-react";
import { memo, type PointerEvent, type ReactNode, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { IconButton } from "./icon-button.tsx";
import { ContextMenu, MenuItem, MenuSeparator } from "./menu.tsx";
import { skipMenuHandler } from "./menu-events.ts";
import { StatusIndicator, type AgentStatus } from "./status.tsx";
import { TabLabel } from "./tab-label.tsx";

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

const sameTab = (a: WorkspaceTab, b: WorkspaceTab): boolean =>
  a.id === b.id &&
  a.title === b.title &&
  a.icon === b.icon &&
  a.status === b.status &&
  a.controls === b.controls &&
  a.pinned === b.pinned &&
  a.closing === b.closing;

const sameKeys = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.join("\u0000") === b.join("\u0000"));

/**
 * A strip draws its tabs afresh on every render, and a terminal event renders the strip; a tab whose own fields and
 * place did not change draws nothing again, so one tab's title costs one tab, not every tab of the space (#2086).
 */
function sameItem(a: TabItemProps, b: TabItemProps): boolean {
  return (
    sameTab(a.tab, b.tab) &&
    a.index === b.index &&
    a.local === b.local &&
    a.active === b.active &&
    a.leftmost === b.leftmost &&
    a.rightmost === b.rightmost &&
    a.closesRight === b.closesRight &&
    a.closesOthers === b.closesOthers &&
    a.dragging === b.dragging &&
    a.lifted === b.lifted &&
    a.arrived === b.arrived &&
    a.offset === b.offset &&
    a.placeClass === b.placeClass &&
    a.menuOpen === b.menuOpen &&
    sameKeys(a.moveLeftKeys, b.moveLeftKeys) &&
    sameKeys(a.moveRightKeys, b.moveRightKeys) &&
    a.offers === b.offers &&
    a.actions === b.actions
  );
}

export const TabItem = memo(function TabItem(props: TabItemProps) {
  const { tab, local, active, offers, actions } = props;
  const pinned = tab.pinned === true;
  const menu = useRef<HTMLDivElement | null>(null);
  // A middle click closes an unpinned tab as its close button does, so a busy close still waits (#2913).
  const middleCloses = (button: number): boolean => button === 1 && !pinned && offers.close;
  const item = (
    <div
      role="presentation"
      data-tab-id={tab.id}
      {...(props.dragging ? { "data-dragging": "" } : {})}
      {...(props.lifted ? { "data-lifted": "" } : {})}
      {...(props.arrived ? { "data-arrived": "" } : {})}
      onPointerDown={(event) => actions.pointerDown(event, tab.id, local, pinned)}
      // The press's default would start autoscroll, or paste on Linux, before the auxclick closes the tab.
      onMouseDown={(event) => {
        if (middleCloses(event.button)) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (!middleCloses(event.button)) return;
        event.preventDefault();
        actions.close(stripTabId(tab));
      }}
      onTouchStart={skipMenuHandler}
      onContextMenu={(event) => {
        if (!actions.touching()) return;
        skipMenuHandler(event);
        event.preventDefault();
      }}
      style={props.offset === 0 ? undefined : { translate: `${props.offset}px 0` }}
      className={cn(
        "group relative motion-arrive flex h-[29px] shrink-0 items-center gap-[7px] rounded-workspace border pl-2.5 text-[0.8rem] [--arrive-duration:var(--duration-micro)]",
        // The hover wash comes on at once and fades over --duration-micro (DESIGN.md 6). The list keeps the arrival's
        // opacity and transform, which .motion-arrive would otherwise lose to this utility.
        "transition-[background-color,color,opacity,transform] duration-(--duration-micro) ease-out",
        // A placed tab (dragged, shifting, or settling into its slot) keeps its 120 ms move even under the pointer that
        // dropped it: the hover rule's 0 ms would make it snap (#3536 review).
        !props.placeClass && "hover:duration-0 active:duration-0",
        // As Chrome's strip, every unpinned tab keeps its close button and a pinned one never has it, so each keeps one
        // padding selected or not: selecting a tab never resizes it or moves the tabs after it.
        // An unpinned tab is never narrower than a tab titled "1" (icon, one digit, close button).
        pinned ? "pr-2.5" : "min-w-[70px] pr-1",
        active ? "border-border bg-raised text-foreground" : "border-transparent text-muted-foreground hover:bg-hover",
        props.lifted && "border-border bg-raised shadow-overlay hover:bg-raised",
        props.placeClass,
      )}
    >
      <button
        ref={(element) => actions.button(stripTabId(tab), element)}
        type="button"
        role="tab"
        aria-selected={active}
        aria-controls={tab.controls}
        onClick={() => actions.select(tab.id)}
        onDoubleClick={() => actions.rename(tab.id)}
        {...(pinned ? { title: tab.title, "data-pinned": "" } : {})}
        // The hit area spans the whole tab and half the 3 px gap to the next, past the wrapper's 1 px border:
        // no dead column beside its Close button or between two tabs. Close is drawn above it and the title (z-[2]).
        className="flex min-w-0 items-center gap-[7px] rounded-xs outline-none after:absolute after:inset-y-0 after:-inset-x-[2.5px] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
      >
        {pinned && tab.icon === undefined ? <Pin aria-hidden className="size-3.5 shrink-0" /> : tab.icon}
        {pinned ? <span className="sr-only">{tab.title}</span> : <TabLabel text={tab.title} />}
        {tabStatus(tab, active, pinned)}
      </button>
      {pinned ? null : closeButton(tab, active, actions)}
    </div>
  );
  if (!offers.move) return item;
  return (
    <ContextMenu
      trigger={item}
      // An item that opened a dialog (Rename tab…) has given it the keyboard, and the menu closes a moment
      // later: taking focus back to the tab would lose the name typed meanwhile. The question's first paint can
      // come after that close, so what the item chose decides, not who holds the keyboard as the menu goes.
      finalFocus={() => actions.finalFocus(stripTabId(tab), menu.current)}
      popupRef={menu}
      open={props.menuOpen}
      onOpenChange={(open) => actions.menuOpenChange(stripTabId(tab), open)}
    >
      <TabMenuItems {...props} />
    </ContextMenu>
  );
}, sameItem);

/** The tab is idle without a mark. Working spins, blocked and done show a dot. */
function tabStatus(tab: WorkspaceTab, active: boolean, pinned: boolean) {
  return tab.status === undefined || tab.status === "idle" || tab.status === "unknown" ? null : (
    <StatusIndicator
      status={tab.status}
      className={cn(
        "size-3",
        // An unpinned tab draws it in its Close's kept place, centred on it (pr-1 and half of size-5), and Close
        // takes the place wherever Close shows: under a hovering pointer, on focus, while closing, and on the
        // selected tab while a finger is the pointer (HIG, Pointing devices: a tabbed window's close button).
        // It stays inside the tab button, so the tab's status is still read with the tab.
        !pinned &&
          "pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 transition-opacity duration-(--duration-micro) ease-out group-hover:opacity-0 group-has-[[data-tab-close]:focus-visible]:opacity-0 group-has-[[role=tab]:focus-visible]:opacity-0",
        !pinned && active && "coarse:opacity-0 [:root[data-pointer=touch]_&]:opacity-0",
        !pinned && tab.closing === true && "opacity-0",
      )}
    />
  );
}

function closeButton(tab: WorkspaceTab, active: boolean, actions: TabActions) {
  return (
    <IconButton
      label={`Close ${tab.title}`}
      icon={<X />}
      data-tab-close
      loading={tab.closing === true}
      onClick={(event) => {
        // A finger has no hover to show an inactive tab's Close first, so its tap there selects the tab. The root
        // still names the last pointer when a finger's first tap lands, so this, not the class below, decides it.
        const native = event.nativeEvent;
        const finger = "pointerType" in native && native.pointerType === "touch";
        if (!active && finger) actions.select(tab.id);
        else actions.close(stripTabId(tab));
      }}
      className={cn(
        // Its place is kept while hidden, so showing it never resizes the tab. A mouse shows it over the tab, the
        // keyboard on focus. A finger has no hover, by the device (coarse:) or by the last pointer (data-pointer,
        // a touchscreen laptop's finger), so there only the selected tab shows and takes it.
        "relative z-[2] ml-auto size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-has-[[role=tab]:focus-visible]:opacity-100 [&_svg:not([data-slot=spinner])]:size-3",
        active
          ? "coarse:opacity-100 [:root[data-pointer=touch]_&]:opacity-100"
          : "text-muted-foreground hover:text-foreground coarse:pointer-events-none [:root[data-pointer=touch]_&]:pointer-events-none",
        tab.closing === true && "opacity-100",
      )}
    />
  );
}

function TabMenuItems(props: TabItemProps) {
  const { tab, index, leftmost, rightmost, closesRight, closesOthers, offers, actions } = props;
  const pinned = tab.pinned === true;
  return (
    <>
      <MenuItem
        icon={<ArrowLeft />}
        disabled={index <= leftmost}
        {...(props.moveLeftKeys === undefined ? {} : { keys: props.moveLeftKeys })}
        onClick={() => actions.move(tab.id, index - 1)}
      >
        Move tab left
      </MenuItem>
      <MenuItem
        icon={<ArrowRight />}
        disabled={index >= rightmost}
        {...(props.moveRightKeys === undefined ? {} : { keys: props.moveRightKeys })}
        onClick={() => actions.move(tab.id, index + 1)}
      >
        Move tab right
      </MenuItem>
      {offers.rename ? (
        <MenuItem
          icon={<Pencil />}
          onClick={() => {
            actions.handOn();
            actions.rename(tab.id);
          }}
        >
          Rename tab…
        </MenuItem>
      ) : null}
      {offers.newTab ? (
        <MenuItem
          icon={<Plus />}
          onClick={() => {
            actions.handOn();
            actions.newTab();
          }}
        >
          New tab
        </MenuItem>
      ) : null}
      {offers.pin ? (
        <MenuItem icon={pinned ? <PinOff /> : <Pin />} onClick={() => actions.pin(tab.id, !pinned)}>
          {pinned ? "Unpin tab" : "Pin tab"}
        </MenuItem>
      ) : null}
      {offers.close && !pinned ? (
        <MenuItem icon={<X />} onClick={() => actions.close(stripTabId(tab))}>
          Close tab
        </MenuItem>
      ) : null}
      {offers.closeSet ? (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<ArrowRightToLine />}
            disabled={!closesRight}
            onClick={() => actions.closeSet(stripTabId(tab), "right")}
          >
            Close tabs to the right
          </MenuItem>
          <MenuItem
            icon={<CopyX />}
            disabled={!closesOthers}
            onClick={() => actions.closeSet(stripTabId(tab), "others")}
          >
            Close other tabs
          </MenuItem>
        </>
      ) : null}
    </>
  );
}
