import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked, type PopoverAnchor } from "../popover.tsx";
import { str } from "../props.ts";
import { NavBarItem } from "./nav-bar-item.tsx";
import { type NavItem, type NavSub, type NavVariant, parseNavItems } from "./nav-items.ts";
import { NavPanel } from "./nav-panel.tsx";
import { useNavInk } from "./use-nav-ink.ts";

export function Nav({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: NavVariant = p["variant"] === "links" ? "links" : "pills";
  const items = parseNavItems(p["items"]);
  const [askedActive, askActive] = useAsked<string>(p["active"]);
  const active = askedActive ?? str(p["active"]);
  const [askedOpen, askOpen] = useAsked<string | null>(p["open"]);
  const openProp = str(p["open"]) ?? null;
  const openId = askedOpen !== undefined ? askedOpen : openProp;
  const openItem = items.find((item) => item.id === openId && item.subs.length > 0);
  const activeItem = items.find((item) => item.id === active || item.subs.some((sub) => sub.id === active));
  const activeItemId = activeItem?.id;
  const itemsKey = items
    .map((item) => `${item.id}:${item.label}:${item.count ?? ""}:${item.subs.map((sub) => sub.id).join(",")}`)
    .join("|");

  const barRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const ink = useNavInk(variant, barRef, itemRefs, activeItemId, itemsKey);

  useLayoutEffect(() => {
    if (openItem === undefined) {
      setAnchor(null);
      return;
    }
    const trigger = itemRefs.current.get(openItem.id) ?? null;
    if (variant === "links") {
      const bar = barRef.current;
      if (bar === null) return;
      setAnchor({ rect: bar.getBoundingClientRect(), trigger });
    } else if (trigger !== null) {
      setAnchor({ rect: trigger.getBoundingClientRect(), trigger });
    }
  }, [openItem?.id, variant, itemsKey]);

  const select = (itemId: string): void => {
    if (surface === null) return;
    askActive(itemId);
    surface.send({ ev: "select", id: node.id, item: itemId });
  };

  const clickItem = (item: NavItem): void => {
    if (surface === null) return;
    if (item.subs.length > 0) {
      askOpen(openId === item.id ? null : item.id);
      return;
    }
    select(item.id);
  };

  const pickSub = (sub: NavSub): void => {
    if (surface === null) return;
    askActive(sub.id);
    askOpen(null);
    surface.send({ ev: "select", id: node.id, item: sub.id });
  };

  const itemRef =
    (id: string) =>
    (element: HTMLElement | null): void => {
      if (element === null) itemRefs.current.delete(id);
      else itemRefs.current.set(id, element);
    };

  return (
    <div className={cn("min-w-0", variant === "links" ? "w-full" : "w-fit")}>
      <div
        ref={barRef}
        role="menubar"
        data-variant={variant}
        className={cn(
          variant === "links"
            ? "relative flex w-full items-center gap-1 border-b border-border"
            : "inline-flex w-fit items-center gap-0.5 rounded-[11px] bg-muted p-[3px]",
        )}
      >
        {items.map((item) => (
          <NavBarItem
            key={item.id}
            item={item}
            variant={variant}
            active={item.id === activeItemId}
            open={item.id === openItem?.id}
            itemRef={itemRef(item.id)}
            onClick={() => clickItem(item)}
          />
        ))}
        {variant === "links" && ink !== null ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-primary transition-[transform,width] duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(${ink.left}px)`, width: ink.width }}
          />
        ) : null}
      </div>
      {openItem !== undefined && anchor !== null ? (
        <NavPanel
          item={openItem}
          variant={variant}
          active={active}
          anchor={anchor}
          onPick={pickSub}
          onClose={() => askOpen(null)}
        />
      ) : null}
    </div>
  );
}
