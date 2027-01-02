import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import type { NavItem, NavVariant } from "./nav-items.ts";

export function NavBarItem({
  item,
  variant,
  active,
  open,
  itemRef,
  onClick,
}: {
  readonly item: NavItem;
  readonly variant: NavVariant;
  readonly active: boolean;
  readonly open: boolean;
  readonly itemRef: (element: HTMLElement | null) => void;
  readonly onClick: () => void;
}): ReactNode {
  const hasSubs = item.subs.length > 0;
  return (
    <div
      ref={itemRef}
      role="menuitem"
      data-item={item.id}
      aria-current={active ? "page" : undefined}
      aria-haspopup={hasSubs ? "menu" : undefined}
      aria-expanded={hasSubs ? open : undefined}
      onClick={onClick}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "flex cursor-pointer items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none",
        variant === "links"
          ? cn("relative h-9 px-2.5 text-muted-foreground hover:text-foreground", active && "text-foreground")
          : cn(
              "h-[26px] rounded-[11px] px-2.5",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            ),
      )}
    >
      {item.icon === undefined ? null : <Glyph name={item.icon} size={14} className="shrink-0" />}
      <span className="min-w-0 truncate">{item.label}</span>
      {item.count === undefined ? null : (
        <span
          className={cn(
            "rounded-full px-1.5 text-[10.5px] font-medium tabular-nums",
            active ? "bg-primary/15 text-primary" : "bg-foreground/10 text-muted-foreground",
          )}
        >
          {item.count}
        </span>
      )}
      {hasSubs ? (
        <Glyph
          name="chev"
          size={12}
          className={cn(
            "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      ) : null}
    </div>
  );
}
