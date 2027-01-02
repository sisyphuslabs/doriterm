import { useSurfaceRef } from "../lib/transition-source.ts";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { type ComponentProps, type ReactElement, type ReactNode, type RefObject, useCallback, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { modalLayer, overlaySurface } from "./overlay.ts";
import { bounded, revealCurrent, TakeKeyboard, CloseMenu } from "./menu-popup.tsx";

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
            <TakeKeyboard popup={popup} />
            <CloseMenu.Provider value={close}>{children}</CloseMenu.Provider>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
