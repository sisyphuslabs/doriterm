import { cn } from "@doriface/ui";
import type { ReactNode, RefObject } from "react";
import { Glyph } from "../icons.tsx";
import { isMarked, type MenuItem, type MenuVariant } from "./menu-items.ts";

const itemRole = (item: MenuItem): "menuitemradio" | "menuitemcheckbox" | "menuitem" =>
  item.radio !== undefined ? "menuitemradio" : item.checked !== undefined ? "menuitemcheckbox" : "menuitem";

function leadClass(item: MenuItem, dense: boolean): string {
  if (item.detail === undefined) return cn("flex shrink-0 items-center justify-center", dense ? "w-3.5" : "w-4");
  return cn(
    "flex shrink-0 items-center justify-center rounded-md bg-muted",
    dense ? "size-6" : "size-8",
    item.danger && "bg-destructive/10",
  );
}

function LeadMark({
  item,
  checked,
  size,
}: {
  readonly item: MenuItem;
  readonly checked: boolean;
  readonly size: number;
}): ReactNode {
  if (checked && item.radio !== undefined) return <span className="inline-block size-1.5 rounded-full bg-current" />;
  if (checked && item.checked !== undefined) return <Glyph name="check" size={size} />;
  return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
}

export function MenuRow({
  item,
  variant,
  active,
  checked,
  submenuOpen,
  rowRef,
  onChoose,
  onOpenSub,
}: {
  readonly item: MenuItem;
  readonly variant: MenuVariant;
  readonly active: boolean;
  readonly checked: boolean;
  readonly submenuOpen: boolean | undefined;
  readonly rowRef: RefObject<HTMLDivElement | null> | undefined;
  readonly onChoose: () => void;
  readonly onOpenSub: (() => void) | undefined;
}): ReactNode {
  const off = item.disabled !== false;
  const rich = item.detail !== undefined;
  const submenu = onOpenSub !== undefined;
  const dense = variant === "dense";
  const click = (): void => {
    if (off) return;
    if (onOpenSub !== undefined) onOpenSub();
    else onChoose();
  };
  return (
    <div
      ref={rowRef}
      role={itemRole(item)}
      data-act={item.id}
      aria-checked={isMarked(item) ? checked : undefined}
      aria-disabled={off || undefined}
      aria-haspopup={submenu ? "menu" : undefined}
      aria-expanded={submenu ? submenuOpen : undefined}
      title={typeof item.disabled === "string" ? item.disabled : undefined}
      onClick={click}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={off ? undefined : onOpenSub}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 text-left",
        dense ? "min-h-6 text-[12.5px]" : "min-h-7 text-[13px]",
        rich && "py-1.5",
        off ? "cursor-default opacity-50" : "cursor-pointer",
        active && "bg-muted",
        !off && !active && "hover:bg-muted",
        item.danger && "text-destructive",
        "transition-colors duration-100 motion-reduce:transition-none",
      )}
    >
      <span className={leadClass(item, dense)}>
        <LeadMark item={item} checked={checked} size={dense ? 12 : 14} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", rich && "font-medium")}>{item.label}</span>
        {rich ? <span className="block truncate text-[11.5px] text-muted-foreground">{item.detail}</span> : null}
      </span>
      {item.keys === undefined ? null : (
        <kbd className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.keys}</kbd>
      )}
      {submenu ? <Glyph name="chev-r" size={12} className="shrink-0 text-muted-foreground" /> : null}
    </div>
  );
}
