import { useSurfaceRef } from "../lib/transition-source.ts";
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../lib/cn.ts";
import { type Waiting, waitingProps } from "../lib/waiting.ts";
import { skipMenuHandler } from "./menu-events.ts";
import { Kbd } from "./kbd.tsx";
import { fitsViewportWidth, modalLayer, overlaySurface } from "./overlay.ts";

export interface MenuProps {
  readonly trigger: ReactElement;
  readonly children: ReactNode;
  readonly align?: "start" | "center" | "end";
  readonly className?: string;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Before an enabled item handles a pointer or keyboard activation, including in a submenu. */
  readonly onItemPress?: (popup: HTMLElement) => void;
  /** Keeps the requested side even near a viewport edge; for static previews. */
  readonly fixedSide?: boolean;
  /** Where focus goes once it closes (Base UI's finalFocus); by default back to the trigger. */
  readonly finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
  /** Set to the popup element while it is mounted, for a finalFocus that must tell its own popup from another menu. */
  readonly popupRef?: RefObject<HTMLDivElement | null>;
  /** false: the page stays live while it is open, so what an item starts can take the keyboard at once. */
  readonly modal?: boolean;
  /** The trigger cannot open the menu now: Base UI's trigger owns the button's disabled state, so it is set here. */
  readonly disabled?: boolean;
  /** Given while what the menu offers waits (its trigger's `waiting`): a press runs this, which says why, and opens nothing. */
  readonly refuse?: (() => void) | undefined;
}

/**
 * A popup never grows past the room the viewport leaves it: it is capped at the positioner's available height and
 * width, and scrolls inside. Fixed positioning measures that room against the visual viewport, so a phone's soft keyboard counts.
 */
const bounded = cn("max-h-(--available-height) overflow-y-auto overscroll-contain", fitsViewportWidth);

/** Brings the item marked `aria-current` (the session open now) into view inside an opened menu. */
function revealCurrent(popup: HTMLElement | null): void {
  popup?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

/** Closes the Menu an item is in, for a submenu's row that acts on a click as well as opening its submenu. */
const CloseMenu = createContext<() => void>(() => {});

export function Menu(props: MenuProps) {
  const {
    trigger,
    children,
    align = "start",
    className,
    defaultOpen,
    onOpenChange,
    onItemPress,
    fixedSide = false,
    finalFocus,
    popupRef,
    modal,
    disabled = false,
    refuse,
  } = props;
  const popup = useRef<HTMLDivElement | null>(null);
  const actions = useRef<BaseMenu.Root.Actions | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const surface = useSurfaceRef("floating", popup, anchor);
  const close = useCallback(() => actions.current?.close(), []);
  return (
    <BaseMenu.Root
      actionsRef={actions}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      {...(modal === undefined ? {} : { modal })}
      onOpenChange={(open, details) => {
        if (!open || refuse === undefined) return onOpenChange?.(open);
        details.cancel();
        refuse();
      }}
      onOpenChangeComplete={(open) => open && revealCurrent(popup.current)}
    >
      <BaseMenu.Trigger ref={anchor} render={trigger} disabled={disabled} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          {...(fixedSide ? { collisionAvoidance: { side: "none" } } : {})}
          align={align}
          sideOffset={6}
          positionMethod="fixed"
          className={modalLayer}
        >
          <BaseMenu.Popup
            ref={(element) => {
              surface(element);
              if (popupRef !== undefined) popupRef.current = element;
            }}
            onClickCapture={(event) => {
              if (onItemPress === undefined || !(event.target instanceof Element)) return;
              const item = event.target.closest('[role="menuitem"]');
              if (item !== null && !item.matches('[aria-disabled="true"],[data-disabled]')) {
                onItemPress(event.currentTarget);
              }
            }}
            {...(finalFocus === undefined ? {} : { finalFocus })}
            className={cn(overlaySurface, "min-w-48 p-1", bounded, className)}
          >
            <CloseMenu.Provider value={close}>{children}</CloseMenu.Provider>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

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
  const surface = useSurfaceRef("floating", popupRef, anchor);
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
  const surface = useSurfaceRef("floating");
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
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** A line of text at the head of a menu, not an item: e.g. where a link really goes. */
export function MenuCaption({ children }: { readonly children: ReactNode }) {
  return <div className="max-w-80 px-2 pt-1 pb-1.5 font-mono text-xs break-all text-muted-foreground">{children}</div>;
}

/** Why the items below it are disabled, in a sentence; they name it by `id` in aria-describedby. */
export function MenuReason({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  return (
    <p id={id} className="max-w-64 px-2 pt-1 pb-1.5 text-xs text-pretty text-muted-foreground">
      {children}
    </p>
  );
}

/** A menu item lights at once and fades over --duration-micro when the pointer or the keys move on (DESIGN.md 6). */
const HIGHLIGHT_FEEL = "transition-[background-color] duration-(--duration-micro) ease-out data-highlighted:duration-0";

const ITEM = cn(
  // A label too long for the menu's width wraps, so the row grows from its usual height instead of running out.
  "flex min-h-(--row) cursor-default items-center gap-2.5 rounded-[calc(var(--radius-lg)-0.25rem-1px)] px-2 py-1 text-sm outline-none",
  "data-highlighted:bg-hover [&_svg:not([data-slot=spinner])]:size-3.5 [&_svg]:text-muted-foreground",
  HIGHLIGHT_FEEL,
);

const DISABLED = cn(
  "data-disabled:text-disabled-ink data-disabled:[&_svg]:text-disabled-ink",
  // Highlighted (a disabled item stays reachable by the keys), it sits on the hover wash, where only the muted ink keeps
  // 4.5:1 in every theme.
  "data-disabled:data-highlighted:text-muted-foreground data-disabled:data-highlighted:[&_svg]:text-muted-foreground",
);

export interface MenuItemProps extends Omit<ComponentProps<typeof BaseMenu.Item>, "className" | "children"> {
  readonly icon?: ReactNode;
  readonly keys?: readonly string[];
  readonly destructive?: boolean;
  /** Cannot run now and says why; a press still reaches `onClick`, which tells the person instead of acting. */
  readonly waiting?: Waiting | null | undefined;
  readonly children: ReactNode;
}

export function MenuItem({ icon, keys, destructive = false, waiting, children, ...props }: MenuItemProps) {
  return (
    <BaseMenu.Item
      {...props}
      {...waitingProps(waiting)}
      className={cn(ITEM, destructive && "text-destructive [&_svg]:text-destructive", DISABLED)}
    >
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
      {keys === undefined ? null : <Kbd keys={keys} />}
    </BaseMenu.Item>
  );
}

export interface MenuSubmenuProps {
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly keys?: readonly string[];
  /** What a click on the row itself does; the whole menu then closes. Hover or ArrowRight opens the submenu. */
  readonly onClick?: () => void;
  readonly children: ReactNode;
}

/** A row that opens more items beside it, e.g. the agents a new terminal can start as (#3201). */
export function MenuSubmenu({ label, icon, keys, onClick, children }: MenuSubmenuProps) {
  const close = useContext(CloseMenu);
  // Where the row's action put the keyboard (a new terminal's type-ahead input): the closing menu focuses its trigger
  // again for a moment, and the trigger hands that focus straight back (#3281).
  const anchor = useRef<HTMLButtonElement>(null);
  const surface = useSurfaceRef("floating", undefined, anchor);
  const handedTo = useRef<HTMLElement | null>(null);
  const stopWatching = useRef<() => void>(() => {});
  useEffect(() => () => stopWatching.current(), []);
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger
        ref={anchor}
        className={cn(ITEM, DISABLED)}
        {...(onClick === undefined
          ? {}
          : {
              onClick: (event: MouseEvent<HTMLElement>) => {
                skipMenuHandler(event);
                const trigger = event.currentTarget;
                const menu = trigger.closest('[role="menu"]');
                stopWatching.current();
                const watch = (focus: FocusEvent): void => {
                  const target = focus.target;
                  if (target instanceof HTMLElement && menu?.contains(target) !== true) handedTo.current = target;
                };
                document.addEventListener("focusin", watch, true);
                stopWatching.current = () => document.removeEventListener("focusin", watch, true);
                onClick();
                close();
              },
              onFocus: () => {
                const target = handedTo.current;
                if (target?.isConnected === true) target.focus();
              },
            })}
      >
        {icon}
        <span className="min-w-0 flex-1">{label}</span>
        {keys === undefined ? null : <Kbd keys={keys} />}
        <ChevronRight aria-hidden />
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner side="inline-end" align="start" alignOffset={-4} sideOffset={4} positionMethod="fixed">
          <BaseMenu.Popup ref={surface} className={cn(overlaySurface, "min-w-48 p-1", bounded)}>
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

export interface MenuRadioGroupProps {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /** Names the choice, e.g. "Sort agents"; shown as the group's caption. */
  readonly label: string;
  readonly children: ReactNode;
}

/** One choice among menu items: the chosen one carries a check. */
export function MenuRadioGroup({ value, onValueChange, label, children }: MenuRadioGroupProps) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{label}</BaseMenu.GroupLabel>
      <BaseMenu.RadioGroup value={value} onValueChange={(next: unknown) => onValueChange(String(next))}>
        {children}
      </BaseMenu.RadioGroup>
    </BaseMenu.Group>
  );
}

export function MenuRadioItem({
  value,
  icon,
  children,
}: {
  readonly value: string;
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <BaseMenu.RadioItem
      value={value}
      closeOnClick
      className={cn(
        "flex h-(--row) cursor-default items-center gap-2.5 rounded-[calc(var(--radius-lg)-0.25rem-1px)] px-2 text-sm outline-none",
        "data-highlighted:bg-hover [&_svg:not([data-slot=spinner])]:size-3.5 [&_svg]:text-muted-foreground",
        HIGHLIGHT_FEEL,
      )}
    >
      {icon}
      <span className="flex-1">{children}</span>
      <BaseMenu.RadioItemIndicator className="[&_svg]:text-foreground">
        <Check aria-hidden />
      </BaseMenu.RadioItemIndicator>
    </BaseMenu.RadioItem>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="my-1 h-px bg-border" />;
}
