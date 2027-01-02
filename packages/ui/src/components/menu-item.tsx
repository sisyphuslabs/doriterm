import { useSurfaceRef } from "../lib/transition-source.ts";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { type ComponentProps, type MouseEvent, type ReactNode, useContext, useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { type Waiting, waitingProps } from "../lib/waiting.ts";
import { skipMenuHandler } from "./menu-events.ts";
import { Kbd } from "./kbd.tsx";
import { overlaySurface } from "./overlay.ts";
import { bounded, CloseMenu } from "./menu-popup.tsx";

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
