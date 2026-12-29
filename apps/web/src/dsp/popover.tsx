import { cn } from "@doriface/ui";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useUncontained } from "./use-uncontained.ts";

export interface PopoverRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type PopoverAnchor =
  | {
      readonly rect: PopoverRect;
      readonly align?: "start" | "end" | undefined;
      readonly trigger?: Element | null | undefined;
    }
  | {
      readonly x: number;
      readonly y: number;
      readonly trigger?: Element | null | undefined;
    };

export type PopoverCloseReason = "escape" | "outside";

const GAP_PX = 4;
const CLICK_AFTER_PRESS_MS = 400;
const EDGE_PX = 8;

function positionStyle(anchor: PopoverAnchor): CSSProperties {
  if ("rect" in anchor) {
    const style: CSSProperties = { position: "fixed", top: anchor.rect.bottom + GAP_PX, zIndex: 50 };
    if (anchor.align === "end") {
      const viewport = typeof window === "undefined" ? anchor.rect.right : window.innerWidth;
      style.right = Math.max(0, viewport - anchor.rect.right);
    } else {
      style.left = anchor.rect.left;
    }
    return style;
  }
  return { position: "fixed", left: anchor.x, top: anchor.y, zIndex: 50 };
}

/** A fixed panel anchored to an element rect or a point; Escape and an outside press close it, and one that would run past the window's edge is moved back inside. */
export function Popover({
  anchor,
  onClose,
  className,
  style,
  role,
  label,
  onContextMenu,
  children,
}: {
  readonly anchor: PopoverAnchor;
  readonly onClose: (reason: PopoverCloseReason) => void;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  readonly role?: string | undefined;
  readonly label?: string | undefined;
  readonly onContextMenu?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pressedAt = useRef(0);
  const trigger = anchor.trigger ?? null;
  const handleClose = useEffectEvent(onClose);
  // Before the panel is measured below: contained, it would stand elsewhere.
  useUncontained(panelRef);

  // A panel wider than the room beside its anchor (a phone) is moved back inside the window, its left edge first;
  // one that would run past the bottom edge (the dock, pinned to the viewport's bottom) flips above its anchor
  // when there is room there, or is clamped onto the screen otherwise. The move is set on the element itself, not
  // in state, so measuring it can never ask for another render.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel === null) return;
    panel.style.transform = "";
    const box = panel.getBoundingClientRect();
    const room = window.innerWidth - EDGE_PX;
    const shiftX = box.left < EDGE_PX ? EDGE_PX - box.left : box.right > room ? room - box.right : 0;

    const viewportBottom = window.innerHeight - EDGE_PX;
    const anchorTop = "rect" in anchor ? anchor.rect.top : anchor.y;
    let shiftY = 0;
    if (box.bottom > viewportBottom) {
      const flippedTop = anchorTop - GAP_PX - box.height;
      shiftY = flippedTop >= EDGE_PX ? flippedTop - box.top : Math.max(EDGE_PX, viewportBottom - box.height) - box.top;
    }

    if (shiftX !== 0 || shiftY !== 0) panel.style.transform = `translate(${shiftX}px, ${shiftY}px)`;
  });

  useEffect(() => {
    const inside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) return false;
      // A press on what its own handler has already taken off the page (a list that replaced itself) was inside.
      if (!target.isConnected) return true;
      if (panelRef.current?.contains(target) === true) return true;
      return trigger !== null && trigger.contains(target);
    };
    const onPress = (event: Event): void => {
      if (inside(event.target)) return;
      pressedAt.current = Date.now();
      handleClose("outside");
    };
    const onClick = (event: Event): void => {
      if (inside(event.target)) return;
      if (Date.now() - pressedAt.current < CLICK_AFTER_PRESS_MS) return;
      handleClose("outside");
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") handleClose("escape");
    };
    document.addEventListener("pointerdown", onPress);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [trigger]);

  return (
    <div
      ref={panelRef}
      role={role}
      aria-label={label}
      onContextMenu={onContextMenu}
      className={cn(
        "fixed z-50 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md",
        className,
      )}
      style={{ ...positionStyle(anchor), ...style }}
    >
      {children}
    </div>
  );
}

/** A local choice stands only while the program's own prop is what it was when the user chose. */
export function useAsked<T>(sent: unknown): readonly [T | undefined, (value: T) => void] {
  const key = JSON.stringify(sent ?? null);
  const [asked, setAsked] = useState<{ readonly value: T; readonly key: string } | null>(null);
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setAsked(null);
  }
  const valid = seen === key ? asked : null;
  return [valid !== null && valid.key === key ? valid.value : undefined, (value) => setAsked({ value, key })];
}
