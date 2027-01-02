import { ArrowLeft, ArrowRight, ArrowRightToLine, CopyX, Pencil, Pin, PinOff, Plus, X } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { IconButton } from "./icon-button.tsx";
import { MenuItem, MenuSeparator } from "./menu-item.tsx";
import { StatusIndicator } from "./status.tsx";
import { type WorkspaceTab, stripTabId, type TabActions, type TabItemProps } from "./workspace-tab.ts";

/** The tab is idle without a mark. Working spins, blocked and done show a dot. */
export function tabStatus(tab: WorkspaceTab, active: boolean, pinned: boolean) {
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

export function closeButton(tab: WorkspaceTab, active: boolean, actions: TabActions) {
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

export function TabMenuItems(props: TabItemProps) {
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
