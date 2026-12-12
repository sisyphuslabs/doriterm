import { type PointerEvent as ReactPointerEvent, type RefObject, useRef } from "react";

/** Past this share of its height, a released sheet is dismissed (iOS dismisses a sheet dragged past about a third). */
const DISMISS_SHARE = 0.35;
/** A release downward faster than this (CSS px per second) dismisses, whatever the distance. */
const FLICK = 800;
/** Dragged above its detent, a sheet follows the finger at a fifth of its travel, as iOS resists the drag. */
const RESIST = 0.2;

/** Whether a bottom sheet released `dragged` px down (of `height`) at `velocity` px/s is dismissed or settles back. */
export function sheetDismisses(dragged: number, height: number, velocity: number): boolean {
  if (velocity > FLICK) return true;
  if (velocity < -FLICK) return false;
  return dragged > height * DISMISS_SHARE;
}

/** Where a sheet stands for a finger `dy` px below where it pressed: it follows down, and resists going up. */
export const sheetOffset = (dy: number): number => (dy >= 0 ? dy : dy * RESIST);

interface Drag {
  readonly id: number;
  readonly y0: number;
  readonly samples: { readonly y: number; readonly t: number }[];
}

/**
 * Lets a bottom sheet be dragged down by its title row, as an iOS sheet is (#3032): it follows the finger, resists being
 * pulled up past its detent, and on release is dismissed (by its own Done, so it closes as any close does) or springs
 * back to its detent on the sheet's own transition. Returns the title row's pointer handler.
 */
export function useSheetDrag(popup: RefObject<HTMLElement | null>): (event: ReactPointerEvent<HTMLElement>) => void {
  const drag = useRef<Drag | null>(null);
  return (event) => {
    const sheet = popup.current;
    if (sheet === null || event.button !== 0 || (event.target instanceof Element && event.target.closest("button")))
      return;
    const row = event.currentTarget;
    row.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, y0: event.clientY, samples: [{ y: event.clientY, t: event.timeStamp }] };
    const move = (moved: PointerEvent): void => {
      const now = drag.current;
      if (now === null || moved.pointerId !== now.id) return;
      now.samples.push({ y: moved.clientY, t: moved.timeStamp });
      sheet.style.transition = "none";
      sheet.style.transform = `translateY(${sheetOffset(moved.clientY - now.y0)}px)`;
    };
    const end = (ended: PointerEvent): void => {
      const now = drag.current;
      if (now === null || ended.pointerId !== now.id) return;
      drag.current = null;
      row.removeEventListener("pointermove", move);
      row.removeEventListener("pointerup", end);
      row.removeEventListener("pointercancel", end);
      const last = now.samples.at(-1) ?? { y: now.y0, t: 0 };
      const first = now.samples.find((sample) => last.t - sample.t <= 100) ?? last;
      const seconds = (last.t - first.t) / 1000;
      const velocity = seconds > 0 ? (last.y - first.y) / seconds : 0;
      const dragged = last.y - now.y0;
      sheet.style.transition = "";
      if (ended.type === "pointerup" && sheetDismisses(dragged, sheet.offsetHeight, velocity)) {
        // The sheet stays where the finger left it until its close starts, then eases off from there.
        new MutationObserver((_, observer) => {
          if (!sheet.hasAttribute("data-ending-style")) return;
          observer.disconnect();
          sheet.style.transform = "";
        }).observe(sheet, { attributes: true, attributeFilter: ["data-ending-style"] });
        sheet.querySelector<HTMLElement>("[data-sheet-done]")?.click();
        return;
      }
      sheet.style.transform = "";
    };
    row.addEventListener("pointermove", move);
    row.addEventListener("pointerup", end);
    row.addEventListener("pointercancel", end);
  };
}
