import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { PopoverAnchor, PopoverRect } from "../popover.tsx";

interface MenuPlace {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  /** Null until the trigger has been measured: the menu is drawn from then on. */
  readonly anchor: PopoverAnchor | null;
  readonly style: CSSProperties | undefined;
}

/** Where the open menu of a select stands: under its trigger, or above it where there is no room below. */
export function useMenuPlace(open: boolean): MenuPlace {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<PopoverRect | null>(null);
  const [menuBox, setMenuBox] = useState<{ readonly width: number; readonly height: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setRect(null);
      setMenuBox(null);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) return;
    const box = trigger.getBoundingClientRect();
    setRect((previous) =>
      previous !== null &&
      previous.left === box.left &&
      previous.top === box.top &&
      previous.right === box.right &&
      previous.bottom === box.bottom
        ? previous
        : { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
    );
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const content = contentRef.current;
    if (content === null) return;
    const next = { width: content.offsetWidth + 10, height: content.offsetHeight + 10 };
    setMenuBox((previous) =>
      previous !== null && previous.width === next.width && previous.height === next.height ? previous : next,
    );
  });

  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  // What the person can see: a phone's soft keyboard shrinks the visual viewport, not the layout one.
  const viewportHeight = typeof window === "undefined" ? 768 : (window.visualViewport?.height ?? window.innerHeight);
  const alignEnd = rect !== null && menuBox !== null && rect.left + menuBox.width > viewportWidth - 8;
  const flipUp =
    rect !== null &&
    menuBox !== null &&
    viewportHeight - rect.bottom < menuBox.height + 8 &&
    rect.top > menuBox.height + 8;
  const anchor: PopoverAnchor | null =
    rect === null ? null : { rect, align: alignEnd ? "end" : "start", trigger: triggerRef.current };
  const style: CSSProperties | undefined =
    flipUp && rect !== null && menuBox !== null ? { top: Math.max(8, rect.top - 4 - menuBox.height) } : undefined;
  return { triggerRef, contentRef, anchor, style };
}
