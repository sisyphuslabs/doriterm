import { type KeyboardEvent, type ReactElement, type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { ContextMenu } from "./context-menu.tsx";
import { skipMenuHandler, skipTouchMenu } from "./menu-events.ts";

export interface RowWithActionsProps {
  /** The row's own button; it stays the list's stop, and ArrowRight reaches the actions (see the sidebar's roving). */
  readonly row: ReactElement;
  /** Always-visible leading control (e.g. a tree fold button), positioned by the caller over the row's reserved slot. */
  readonly leading?: ReactNode;
  /** Where the leading control sits: over the row's start slot, or at the foot of a card's trailing end. */
  readonly leadingAt?: "start" | "foot";
  /** Shown over the row's trailing meta on hover, keyboard focus, or while one of their menus is open. */
  readonly actions: ReactNode;
  /**
   * The row's menu items, opened at the pointer by a right-click (Ctrl+click on macOS) or by the Menu key: the same
   * items its "..." action holds, so a right-click finds what the button offers (#699).
   */
  readonly menu?: ReactNode;
  /**
   * Keeps the actions drawn on a coarse pointer, where there is no hover to reveal them: only for a row that can give
   * them room, which this asks the row's own button for with a trailing pad (#798). A row that cannot, like a space
   * whose status dot and tab count are its own signal, leaves this off and keeps its actions on hover.
   */
  readonly coarseActions?: boolean;
  /**
   * A sub-agent's row under its parent, marked `data-nested` so a list draws its dividers by an attribute of its own
   * children. Read through `:has()` instead, every node inserted anywhere on the page restyles the whole page (#3459 S1).
   */
  readonly nested?: boolean;
  readonly className?: string;
}

const SHOWN =
  "group-hover/row:visible group-focus-within/row:visible group-has-[[data-popup-open]]/row:visible group-data-popup-open/row:visible";
const MASKED =
  "[&:is(:hover,:focus-within,:has([data-popup-open]),[data-popup-open])_[data-row-meta]]:invisible data-popup-open:outline-2 data-popup-open:outline-solid data-popup-open:-outline-offset-2 data-popup-open:outline-ring";
/**
 * Held on a coarse pointer: the actions are drawn (24 px apart, should a row show more than one, so their centred 44 px
 * hit areas do not meet), and the row's own button gives them the width they take: the agent row shows only its "..."
 * on touch (#950), so one 24 px button and the 4 px inset. Nothing the row draws runs under it. The pad goes on the
 * button, not the wrapper, so its hover wash still spans the row.
 */
const COARSE_SHOWN = `${SHOWN} coarse:visible coarse:gap-6`;
const COARSE_ROOM = "coarse:[&>button]:pr-8";

/**
 * Shift+F10 or the Menu key opens the row's menu under the row, on every platform: Blink opens it from those keys only
 * outside macOS, so the row opens it itself and keeps Blink's own from opening it twice.
 */
function openFromKeys(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
  event.preventDefault();
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 8, clientY: box.bottom }),
  );
}

/** A sidebar row with a few trailing actions that take the place of its meta (age, machine, count) when shown. */
export function RowWithActions({
  row,
  leading,
  leadingAt = "start",
  actions,
  menu,
  coarseActions = false,
  nested = false,
  className,
}: RowWithActionsProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const lead = useRef<HTMLSpanElement | null>(null);
  const hasLeading = leading !== undefined && leading !== null && leading !== false;
  // A card's foot control tells the row how much of the bottom line it covers, plus 12 px for its hit area's inset, so
  // the card keeps its space, machine and age clear of it without reserving a guessed width (#3363).
  useLayoutEffect(() => {
    const holder = box.current;
    const control = lead.current;
    if (leadingAt !== "foot" || holder === null || control === null) return;
    const sync = () => holder.style.setProperty("--foot-room", `${control.offsetWidth + 12}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(control);
    return () => {
      observer.disconnect();
      holder.style.removeProperty("--foot-room");
    };
  }, [leadingAt, hasLeading]);
  const element = (
    <div
      ref={box}
      data-nested={nested ? "" : undefined}
      className={cn("group/row relative min-w-0 rounded-md", MASKED, coarseActions && COARSE_ROOM, className)}
      {...(menu === undefined
        ? {}
        : { onTouchStart: skipMenuHandler, onContextMenu: skipTouchMenu, onKeyDown: openFromKeys })}
    >
      {row}
      {hasLeading ? (
        <span
          ref={lead}
          data-row-leading
          className={cn(
            "pointer-events-none absolute flex items-center",
            // The card's trailing meta column (its age) and its bottom where-line baseline (#3359).
            leadingAt === "foot" ? "right-4 bottom-[13px] coarse:right-10" : "inset-y-0 left-0",
          )}
        >
          {leading}
        </span>
      ) : null}
      <span
        className={cn(
          "invisible absolute inset-y-0 right-1 flex items-center gap-0.5",
          coarseActions ? COARSE_SHOWN : SHOWN,
        )}
      >
        {actions}
      </span>
    </div>
  );
  if (menu === undefined) return element;
  return (
    <ContextMenu
      trigger={element}
      // An item that opened a dialog (Rename…) has the keyboard: taking it back to the row would lose a name typed at
      // once, as the tab's menu once did (#590). Otherwise the row's own button gets it back.
      finalFocus={() => {
        const holder = document.activeElement;
        if (holder instanceof HTMLElement && holder.closest('dialog[open][aria-modal="true"],[role="dialog"]') !== null)
          return false;
        return box.current?.querySelector("button") ?? true;
      }}
    >
      {menu}
    </ContextMenu>
  );
}
