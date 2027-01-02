import { createContext, type RefObject, useLayoutEffect } from "react";
import { cn } from "../lib/cn.ts";
import { fitsViewportWidth } from "./overlay.ts";

/**
 * A popup never grows past the room the viewport leaves it: it is capped at the positioner's available height and
 * width, and scrolls inside. Fixed positioning measures that room against the visual viewport, so a phone's soft keyboard counts.
 */
export const bounded = cn("max-h-(--available-height) overflow-y-auto overscroll-contain", fitsViewportWidth);

/** Brings the item marked `aria-current` (the session open now) into view inside an opened menu. */
export function revealCurrent(popup: HTMLElement | null): void {
  popup?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

/**
 * Rendered in every menu's popup: the popup takes the keyboard as it is drawn. Base UI moves the focus in only on the
 * next frame, and a key pressed before that frame still went to what had the focus: a terminal keeps Escape for its
 * program, so the menu never heard it and stayed open (#3946). A microtask, so Base UI has first noted, in this commit's
 * layout effects, where the focus was and goes back to. A focus already inside the popup stays.
 */
export function TakeKeyboard({ popup }: { readonly popup: RefObject<HTMLElement | null> }): null {
  useLayoutEffect(() => {
    queueMicrotask(() => {
      const element = popup.current;
      if (element !== null && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
    });
  }, [popup]);
  return null;
}

/** Closes the Menu an item is in, for a submenu's row that acts on a click as well as opening its submenu. */
export const CloseMenu = createContext<() => void>(() => {});
