import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import type { Waiting } from "../lib/waiting.ts";
import { useTabActions } from "./tab-actions.ts";
import { type TabDragOut, useTabDrag } from "./tab-drag.ts";
import { DropCaret, DropIndicator, DropSlot, type TabDropSlot } from "./tab-drop.tsx";
import { placement } from "./drop-placement.ts";
import { TabItem, stripTabId, type WorkspaceTab } from "./tab-item.tsx";
import { TabNewButton } from "./tab-new-button.tsx";
import { TabOverflowMenu } from "./tab-overflow-menu.tsx";
import { type TabOverflow, useTabOverflow } from "./tab-overflow.ts";
import { tabWheelStep } from "./tab-wheel.ts";

export type { TabDragOut } from "./tab-drag.ts";
export type { TabDropSlot } from "./tab-drop.tsx";
export type { WorkspaceTab } from "./tab-item.tsx";

/**
 * One group of tabs, pinned or not: it scrolls sideways once its tabs no longer fit, fading the edge that hides tabs.
 * While both fit, both keep their natural width. When they do not, the other tabs give way first (their shrink weight is
 * a thousand times the pinned group's), so pinned tabs stay whole (#1621) until the others are down to their padding;
 * only then does the pinned group shrink and scroll, and a strip of only pinned tabs may use all of it (review of #2865).
 */
const STRIP_GROUP = cn(
  "relative flex min-w-0 items-center gap-[3px] overflow-x-auto overflow-y-hidden px-1 py-1 coarse:pr-2",
  "data-overflow-start:[mask-image:linear-gradient(to_right,transparent,black_16px)]",
  "data-overflow-end:[mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]",
  "data-overflow-start:data-overflow-end:[mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-16px),transparent)]",
);

const edgeAttributes = (edges: TabOverflow) => ({
  ...(edges.start ? { "data-overflow-start": "" } : {}),
  ...(edges.end ? { "data-overflow-end": "" } : {}),
});

/** A tab that moved, by any path (drag, its menu, a key); counted so moving it to the same place again is news. */
export interface TabMoved {
  readonly id: string;
  readonly count: number;
}

export interface TabBarProps {
  readonly tabs: readonly WorkspaceTab[];
  readonly activeId: string;
  readonly onSelect?: (id: string) => void;
  readonly onClose?: (id: string) => void;
  /** Pins or unpins a tab from its menu (#1561). */
  readonly onPin?: (id: string, pinned: boolean) => void;
  /** "Close tabs to the right" and "Close other tabs" from a tab's menu; neither closes a pinned tab (#1561). */
  readonly onCloseSet?: (id: string, which: "right" | "others") => void;
  readonly onNew?: () => void;
  /** New tab cannot start a terminal now (the line to its machine is down): it stays in place and says why. */
  readonly newWaiting?: Waiting | null;
  /** herdr-app's new menu: given, the strip's New tab button opens it (#466 item 7); else the button is `onNew`. */
  readonly newMenu?: ReactNode;
  /** Asks for a tab's name: a double-click on it, as herdr-app's strip, and Rename tab in its menu. */
  readonly onRename?: (id: string) => void;
  /** Moves a tab so it ends at index `to` of `tabs`; without it tabs neither drag nor offer Move in their menu. */
  readonly onMove?: (id: string, to: number) => void;
  /** The New tab shortcut as key chips, from the app's live binding; none when it is unbound. */
  readonly newTabKeys?: readonly string[];
  /** The Move tab left and right shortcuts as key chips, shown in each tab's menu. */
  readonly moveKeys?: { readonly left?: readonly string[]; readonly right?: readonly string[] };
  /** The last move, which the strip announces to screen readers once, as it stood when the tab moved. */
  readonly moved?: TabMoved | null;
  /** Before the tabs, e.g. the button that brings a hidden sidebar back where the sidebar was. */
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  /** Shows edge fades and an "All tabs" menu when the tab scroller overflows horizontally. Defaults to true. */
  readonly overflow?: boolean;
  /** Ref to the strip's outer bar element, e.g. to hit-test drops onto the strip. */
  readonly barRef?: RefObject<HTMLDivElement | null>;
  /** Handles a tab dragged past the strip's lower edge onto another drop surface. */
  readonly onDragOut?: TabDragOut;
  /** While a dragged pane header hovers over the strip: the hollow tab where it will land as a tab of its own. */
  readonly dropSlot?: TabDropSlot | null;
  readonly className?: string;
}

/**
 * herdr-app's tab strip: raised pill for the active tab, which alone shows its close button; status glyph instead of
 * colour bars, and a tooltip only on a title cut short; tabs reorder by drag, a wheel's notches step through them, a middle
 * click closes an unpinned tab, and a tab's menu renames, adds or closes.
 */
export function TabBar({
  tabs: given,
  activeId,
  onSelect,
  onClose,
  onPin,
  onCloseSet,
  onNew,
  newWaiting = null,
  newMenu,
  onRename,
  onMove,
  newTabKeys,
  moveKeys,
  moved,
  leading,
  trailing,
  overflow = true,
  barRef,
  onDragOut,
  dropSlot = null,
  className,
}: TabBarProps) {
  // Pinned tabs lead whatever order they come in (#1916), so the count of them below is where the pinned group ends.
  const tabs = [...given.filter((tab) => tab.pinned === true), ...given.filter((tab) => tab.pinned !== true)];
  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // Whether the open tab menu's item handed the keyboard to a question it opened. The choice decides, not who holds
  // the keyboard as the menu closes: the question's first paint can come after that, and the strip would take it back.
  const handedOn = useRef(false);
  const ids = tabs.map((tab) => tab.id);
  const { key, before } = useTabArrivals(tabs);
  // The strip owns a touch's long press: held and moved it drags the tab, held and let go it opens the tab's menu.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Pinned tabs lead (#1561) and sit in a group of their own that scrolls apart from the other tabs (STRIP_GROUP); each
  // group drags within itself, so no drag carries a tab across the last pinned one.
  const firstUnpinned = tabs.findIndex((tab) => tab.pinned !== true);
  const pins = firstUnpinned === -1 ? tabs.length : firstUnpinned;
  const pinnedList = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const wheelCarry = useRef({ pixels: 0 });
  const dragOptions = (from: number) => ({
    onMove: onMove === undefined ? undefined : (id: string, to: number) => onMove(id, to + from),
    onStart: () => setMenuFor(null),
    onHoldRelease: (id: string, x: number, y: number) => {
      const item = list.current?.querySelector(`[data-tab-id="${CSS.escape(id)}"]`);
      item?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    bounds: bar,
    ...(onDragOut === undefined ? {} : { onDragOut }),
  });
  const pinnedDrag = useTabDrag(pinnedList, ids.slice(0, pins), dragOptions(0));
  const restDrag = useTabDrag(scroller, ids.slice(pins), dragOptions(pins));
  const lifted = pinnedDrag.lifted ?? restDrag.lifted;
  const touching = (): boolean => pinnedDrag.touching() || restDrag.touching();

  // With more tabs than fit, the selected one (a new tab lands after it) scrolls into view; New tab no longer scrolls
  // with the tabs to carry them along. Again when its title changes: a new tab's label settles after it arrives.
  const activeTitle = tabs.find((tab) => stripTabId(tab) === activeId)?.title;
  useEffect(() => {
    // The whole tab, with its close button, not only its label button. Only its own group scrolls: scrollIntoView would
    // scroll every scrolled ancestor too, the page around a frame included, and the landing's live mockups pulled the
    // reader back up to themselves as they loaded.
    const tab = buttons.current.get(activeId)?.parentElement ?? null;
    if (tab === null) return;
    const group = [scroller.current, pinnedList.current].find((element) => element?.contains(tab) === true);
    if (group === undefined || group === null) return;
    const box = group.getBoundingClientRect();
    const at = tab.getBoundingClientRect();
    if (at.left < box.left) group.scrollLeft -= box.left - at.left;
    else if (at.right > box.right) group.scrollLeft += Math.min(at.right - box.right, at.left - box.left);
  }, [activeId, key, activeTitle]);

  const overflowKey = `${key}\0${activeId}\0${tabs.map((tab) => tab.title).join("\n")}`;
  const edges = useTabOverflow(scroller, overflow, overflowKey);
  // Pinned tabs shrink and scroll in their own group too, so a strip of mostly or only pinned tabs still says what it
  // hides: either group overflowing offers All tabs (review of #2865).
  const pinEdges = useTabOverflow(pinnedList, overflow && pins > 0, overflowKey);
  const overflowing = edges.start || edges.end || pinEdges.start || pinEdges.end;

  const { actions, offers } = useTabActions(
    { onSelect, onClose, onPin, onCloseSet, onNew, onRename, onMove },
    { pinnedDrag, restDrag, touching },
    { buttons, handedOn, setMenuFor },
  );
  // The hollow tab follows the tab it goes after, in that tab's own group, so the tabs after it make room.
  const slotAfter = (tab: WorkspaceTab, index: number): ReactNode[] =>
    tab.id === dropSlot?.after
      ? [tabItem(tab, index), <DropSlot key="drop-slot" slot={dropSlot} />]
      : [tabItem(tab, index)];
  const lastUnpinned = tabs.findLastIndex((tab) => tab.pinned !== true);

  // One tab, in whichever group it sits: `index` is its place among all the tabs, which the menu's moves use.
  const tabItem = (tab: WorkspaceTab, index: number): ReactNode => {
    const pinned = tab.pinned === true;
    const { drag, settle } = pinned ? pinnedDrag : restDrag;
    const local = pinned ? index : index - pins;
    const place = placement(tab.id, local, drag, settle);
    return (
      <TabItem
        key={tab.instance ?? tab.id}
        tab={tab}
        index={index}
        local={local}
        active={stripTabId(tab) === activeId}
        // Pinned tabs lead and keep to their own side of the strip: a move never crosses the last pinned tab (#1561).
        leftmost={pinned ? 0 : pins}
        rightmost={pinned ? pins - 1 : tabs.length - 1}
        closesRight={lastUnpinned > index}
        closesOthers={firstUnpinned !== -1 && (lastUnpinned !== index || firstUnpinned !== index)}
        dragging={drag?.id === tab.id}
        lifted={lifted === tab.id}
        arrived={before.has(tab.arrivalKey ?? tab.id)}
        offset={place.offset}
        placeClass={place.className}
        menuOpen={menuFor === stripTabId(tab)}
        moveLeftKeys={moveKeys?.left}
        moveRightKeys={moveKeys?.right}
        offers={offers}
        actions={actions}
      />
    );
  };

  return (
    // The row is the titlebar's drag box, padding and gaps included, so the window drags everywhere in it but its
    // controls. A shell that puts a control over the row's start moves the row past it (a margin) rather than unmarking
    // the row: Electron applies the regions in layout order and the last one over a point wins (#643, #688).
    <div
      ref={(element) => {
        bar.current = element;
        if (barRef !== undefined) barRef.current = element;
      }}
      data-titlebar
      {...(dropSlot === null ? {} : { "data-tab-strip-drop": "" })}
      className={cn(
        "flex h-(--tabbar-height) shrink-0 items-center gap-[3px] border-b border-border bg-chrome px-2.5",
        dropSlot !== null && "cursor-grabbing",
        className,
      )}
    >
      {leading}
      <div
        ref={list}
        role="tablist"
        aria-label="Tabs"
        // As herdr-app's strip: a notch of a vertical wheel selects the previous or next tab, wrapping at the ends as
        // tab.next and tab.prev do (#466 item 8); a trackpad's gesture and sideways wheels scroll the strip (#3671).
        onWheel={(event) => {
          const device = { mac: navigator.platform.startsWith("Mac"), ratio: devicePixelRatio };
          const step = tabWheelStep(event.nativeEvent, wheelCarry.current, device);
          if (step === 0) return;
          const at = tabs.findIndex((tab) => stripTabId(tab) === activeId);
          if (at === -1) return;
          const next = tabs[(at + step + tabs.length) % tabs.length];
          if (next !== undefined && stripTabId(next) !== activeId) onSelect?.(next.id);
        }}
        className="flex min-w-0 flex-initial items-center gap-[3px]"
      >
        {pins === 0 ? null : (
          <div
            ref={pinnedList}
            data-tab-pins
            {...edgeAttributes(pinEdges)}
            onClickCapture={pinnedDrag.onClickCapture}
            className={STRIP_GROUP}
          >
            {pinnedDrag.drag === null ? null : <DropIndicator drag={pinnedDrag.drag} />}
            {pinnedDrag.drag === null ? null : <DropCaret drag={pinnedDrag.drag} />}
            {tabs.slice(0, pins).flatMap((tab, index) => slotAfter(tab, index))}
          </div>
        )}
        {/* herdr-app's #tab-scroll: tabs alone scroll, with a scrollbar once they overflow, and gap(3) between them.
            px-1 py-1 holds the buttons' 4 px hit area (after:-inset-1) inside the strip on all sides: past its edge it
            was scrollable overflow (vertical bars #343, and false horizontal overflow when non-growing). On a coarse
            pointer the selected tab's Close grows a 44 px hit area about 7 px past the tab, so the end pads 8 px there
            (tablet-top-bar.e2e.ts fails if that stops holding). */}
        <div
          ref={scroller}
          data-tab-scroll
          {...edgeAttributes(edges)}
          onClickCapture={restDrag.onClickCapture}
          className={cn(STRIP_GROUP, "shrink-[1000]")}
        >
          {restDrag.drag === null ? null : <DropIndicator drag={restDrag.drag} />}
          {restDrag.drag === null ? null : <DropCaret drag={restDrag.drag} />}
          {tabs.slice(pins).flatMap((tab, index) => slotAfter(tab, index + pins))}
        </div>
      </div>

      <TabNewButton onNew={onNew} waiting={newWaiting} menu={newMenu} keys={newTabKeys} />
      {overflowing ? <TabOverflowMenu tabs={tabs} activeId={activeId} onSelect={onSelect} /> : null}
      <div aria-hidden className="flex-1 self-stretch" />
      <MoveAnnouncement tabs={tabs} moved={moved} />
      {trailing}
    </div>
  );
}

function useTabArrivals(tabs: readonly WorkspaceTab[]) {
  // Tabs the strip drew before its last change carry data-arrived, so reordering, pinning (#2013), or giving a
  // provisional tab its saved id does not replay their arrival. Only a tab new to the strip arrives.
  const arrivals = tabs.map((tab) => tab.arrivalKey ?? tab.id);
  const key = tabs.map((tab) => (tab.pinned === true ? `${tab.id}*` : tab.id)).join("\n");
  const [drawn, setDrawn] = useState(() => ({
    key,
    before: new Set<string>(),
    now: new Set(arrivals),
  }));
  if (drawn.key !== key) setDrawn({ key, before: drawn.now, now: new Set(arrivals) });
  return drawn;
}

function MoveAnnouncement({
  tabs,
  moved,
}: {
  readonly tabs: readonly WorkspaceTab[];
  readonly moved: TabMoved | null | undefined;
}) {
  // Said once per move, as the strip stood then: a later title change or a tab opening or closing does not say it again.
  // The count's parity changes the text each time, so a second move to the same place is still read out.
  const [said, setSaid] = useState({ count: 0, text: "" });
  const last = moved ?? null;
  if (last !== null && last.count !== said.count) {
    const at = tabs.findIndex((tab) => tab.id === last.id);
    const tab = tabs[at];
    const text =
      tab === undefined
        ? ""
        : `Moved ${tab.title} to position ${at + 1} of ${tabs.length}${last.count % 2 === 0 ? "" : "\u00a0"}`;
    setSaid({ count: last.count, text });
  }

  return (
    <span role="status" aria-live="polite" className="sr-only">
      {said.text}
    </span>
  );
}
