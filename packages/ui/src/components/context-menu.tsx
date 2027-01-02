import { useSurfaceRef } from "../lib/transition-source.ts";
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../lib/cn.ts";
import { modalLayer, overlaySurface } from "./overlay.ts";
import { bounded, TakeKeyboard } from "./menu-popup.tsx";

export interface ContextMenuProps {
  /** The element whose right-click, Menu key or touch long-press opens the menu at the pointer. */
  readonly trigger: ReactElement;
  readonly children: ReactNode;
  /** Controls the menu; uncontrolled when left out. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Where focus goes when the menu closes (Base UI's finalFocus); its default otherwise. */
  readonly finalFocus?: ComponentProps<typeof BaseContextMenu.Popup>["finalFocus"];
  /** Set to the popup element while it is mounted, for a finalFocus that must tell its own popup from another menu. */
  readonly popupRef?: RefObject<HTMLDivElement | null>;
}

export function ContextMenu({ trigger, children, open, onOpenChange, finalFocus, popupRef }: ContextMenuProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const ownPopup = useRef<HTMLDivElement | null>(null);
  const popup = popupRef ?? ownPopup;
  const surface = useSurfaceRef("floating", popup, anchor);
  return (
    <BaseContextMenu.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange: (next) => onOpenChange(next) })}
    >
      <BaseContextMenu.Trigger ref={anchor} render={trigger} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner positionMethod="fixed" className={modalLayer}>
          <BaseContextMenu.Popup
            ref={surface}
            {...(finalFocus === undefined ? {} : { finalFocus })}
            className={cn(overlaySurface, "min-w-48 p-1", bounded)}
          >
            <TakeKeyboard popup={popup} />
            {children}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

export interface PointMenuProps {
  /** Where the menu opens, in viewport px; null keeps it closed. */
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Names the menu for assistive tech. */
  readonly label: string;
  /** The lowest the menu may reach, in viewport px, when something under it must stay in reach; by default the screen's end. */
  readonly bottom?: number;
}

/**
 * A menu that opens at a point rather than from a trigger: e.g. a link tapped inside a terminal.
 *
 * Closed, it mounts nothing. A closed Base UI menu root still runs its floating, dismiss and list-navigation hooks each
 * time its parent renders, and every terminal pane holds two of these menus (a link's and a held selection's), so 50
 * panes streaming output re-ran 100 closed menus on every pane render (#842). The root is mounted from the moment the
 * menu opens until its close has finished.
 *
 * Base UI runs a menu's enter transition only when its root goes from closed to open, not when it mounts open, so an
 * opening menu first commits its root closed and opens it in a layout effect, before the browser paints: the popup
 * still scales and fades in, and the close still animates out.
 */
export function PointMenu(props: PointMenuProps) {
  const [mounted, setMounted] = useState(false);
  if (props.at === null && !mounted) return null;
  return <MountedPointMenu {...props} mounted={mounted} setMounted={setMounted} />;
}

interface MountedPointMenuProps extends PointMenuProps {
  readonly mounted: boolean;
  readonly setMounted: (mounted: boolean) => void;
}

function MountedPointMenu({ at, onClose, children, label, bottom, mounted, setMounted }: MountedPointMenuProps) {
  const popup = useRef<HTMLDivElement | null>(null);
  const surface = useSurfaceRef("floating", popup);
  const open = at !== null;
  useLayoutEffect(() => setMounted(true), [setMounted]);
  const anchor =
    at === null ? null : { getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }) };
  return (
    <BaseMenu.Root
      open={open && mounted}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && !open && setMounted(false)}
    >
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          anchor={anchor}
          sideOffset={6}
          positionMethod="fixed"
          {...(bottom === undefined ? {} : { collisionPadding: { bottom: window.innerHeight - bottom } })}
          className={modalLayer}
        >
          <BaseMenu.Popup ref={surface} aria-label={label} className={cn(overlaySurface, "min-w-48 p-1", bounded)}>
            <TakeKeyboard popup={popup} />
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
