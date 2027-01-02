import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { Popover, type PopoverAnchor } from "../popover.tsx";
import type { NavItem, NavSub, NavVariant } from "./nav-items.ts";

interface NavSubProps {
  readonly sub: NavSub;
  readonly active: boolean;
  readonly onPick: () => void;
}

function SubCard({ sub, active, onPick }: NavSubProps): ReactNode {
  return (
    <div
      role="menuitem"
      data-sub={sub.id}
      aria-current={active ? "page" : undefined}
      onClick={onPick}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "group flex w-[236px] max-w-full cursor-pointer items-start gap-2.5 rounded-lg p-2 text-left transition-colors duration-150 motion-reduce:transition-none",
        active ? "bg-muted" : "hover:bg-muted",
      )}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 motion-reduce:transition-none",
          active
            ? "bg-primary/15 text-primary"
            : "bg-muted text-muted-foreground group-hover:bg-primary/15 group-hover:text-primary",
        )}
      >
        {sub.icon === undefined ? null : <Glyph name={sub.icon} size={16} />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] font-medium text-foreground">{sub.label}</span>
        {sub.detail === undefined ? null : <span className="truncate text-xs text-muted-foreground">{sub.detail}</span>}
      </span>
    </div>
  );
}

function SubRow({ sub, active, onPick }: NavSubProps): ReactNode {
  return (
    <div
      role="menuitem"
      data-sub={sub.id}
      aria-current={active ? "page" : undefined}
      onClick={onPick}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px]",
        active ? "bg-muted font-medium text-foreground" : "text-foreground hover:bg-muted",
      )}
    >
      {sub.icon === undefined ? null : <Glyph name={sub.icon} size={14} className="shrink-0" />}
      <span className="min-w-0 truncate">{sub.label}</span>
      {sub.detail === undefined ? null : (
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{sub.detail}</span>
      )}
      {active ? (
        <Glyph name="check" size={12} className={cn("shrink-0 text-primary", sub.detail === undefined && "ml-auto")} />
      ) : null}
    </div>
  );
}

export function NavPanel({
  item,
  variant,
  active,
  anchor,
  onPick,
  onClose,
}: {
  readonly item: NavItem;
  readonly variant: NavVariant;
  readonly active: string | undefined;
  readonly anchor: PopoverAnchor;
  readonly onPick: (sub: NavSub) => void;
  readonly onClose: () => void;
}): ReactNode {
  const links = variant === "links";
  const Sub = links ? SubCard : SubRow;
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      role="menu"
      label={item.label}
      style={links && "rect" in anchor ? { width: anchor.rect.right - anchor.rect.left } : undefined}
      className={
        links
          ? "grid grid-cols-2 gap-1 rounded-xl border border-border bg-popover p-2 shadow-lg"
          : "min-w-44 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg"
      }
    >
      {item.subs.map((sub) => (
        <Sub key={sub.id} sub={sub} active={sub.id === active} onPick={() => onPick(sub)} />
      ))}
    </Popover>
  );
}
