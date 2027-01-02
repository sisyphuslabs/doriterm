import { Pin } from "lucide-react";
import { memo, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { ContextMenu } from "./context-menu.tsx";
import { skipMenuHandler } from "./menu-events.ts";
import { LeadBadge } from "./lead-badge.tsx";
import { TabLabel } from "./tab-label.tsx";
import { type WorkspaceTab, stripTabId, type TabItemProps } from "./workspace-tab.ts";
import { tabStatus, closeButton, TabMenuItems } from "./tab-item-parts.tsx";

const sameTab = (a: WorkspaceTab, b: WorkspaceTab): boolean =>
  a.id === b.id &&
  a.title === b.title &&
  a.icon === b.icon &&
  a.status === b.status &&
  a.controls === b.controls &&
  a.pinned === b.pinned &&
  a.lead === b.lead &&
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
        {tab.lead === true ? <LeadBadge /> : null}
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
