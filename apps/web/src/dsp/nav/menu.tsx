import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { Popover, useAsked, type PopoverAnchor } from "../popover.tsx";
import { str } from "../props.ts";
import {
  type MenuItem,
  type MenuEntry,
  type MenuVariant,
  parseMenuEntries,
  checkedSignature,
  chosenMarks,
  containsActive,
} from "./menu-items.ts";
import { MenuRow } from "./menu-row.tsx";
import { MenuTrigger } from "./menu-trigger.tsx";

export const MENU_PANEL: Readonly<Record<MenuVariant, string>> = {
  default: "min-w-40 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg",
  dense: "min-w-40 rounded-lg border border-border bg-popover p-1 text-[12.5px] shadow-lg",
};

function SubmenuItem({
  item,
  submenu,
  variant,
  active,
  checkedOf,
  onChoose,
  open,
  onOpen,
  onClose,
}: {
  readonly item: MenuItem;
  readonly submenu: readonly MenuEntry[];
  readonly variant: MenuVariant;
  readonly active: string | undefined;
  readonly checkedOf: (item: MenuItem) => boolean;
  readonly onChoose: (item: MenuItem) => void;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ readonly x: number; readonly y: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const row = rowRef.current;
    if (row === null) return;
    const rect = row.getBoundingClientRect();
    const next = { x: rect.right + 2, y: rect.top };
    setPos((prev) => (prev !== null && prev.x === next.x && prev.y === next.y ? prev : next));
  }, [open]);

  return (
    <>
      <MenuRow
        item={item}
        variant={variant}
        active={item.id === active}
        checked={checkedOf(item)}
        submenuOpen={open}
        rowRef={rowRef}
        onChoose={() => onChoose(item)}
        onOpenSub={onOpen}
      />
      {open && pos !== null ? (
        <Popover
          anchor={{ x: pos.x, y: pos.y, trigger: rowRef.current }}
          onClose={onClose}
          role="menu"
          className={MENU_PANEL[variant]}
        >
          <MenuList entries={submenu} variant={variant} active={active} checkedOf={checkedOf} onChoose={onChoose} />
        </Popover>
      ) : null}
    </>
  );
}

export function MenuList({
  entries,
  variant,
  active,
  checkedOf,
  onChoose,
}: {
  readonly entries: readonly MenuEntry[];
  readonly variant: MenuVariant;
  readonly active: string | undefined;
  readonly checkedOf: (item: MenuItem) => boolean;
  readonly onChoose: (item: MenuItem) => void;
}): ReactNode {
  const [openSub, setOpenSub] = useState<string | null>(null);
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.kind === "separator") {
          return <div key={`sep-${index}`} role="separator" className="my-1 h-px bg-border" />;
        }
        if (entry.kind === "header") {
          return (
            <div
              key={`head-${index}`}
              role="presentation"
              className="px-2 py-1 text-[11px] font-medium text-muted-foreground"
            >
              {entry.label}
            </div>
          );
        }
        const item = entry.item;
        if (item.items !== undefined) {
          const open =
            openSub === item.id || (active !== undefined && (item.id === active || containsActive(item.items, active)));
          return (
            <SubmenuItem
              key={`item-${index}-${item.id}`}
              item={item}
              submenu={item.items}
              variant={variant}
              active={active}
              checkedOf={checkedOf}
              onChoose={onChoose}
              open={open}
              onOpen={() => setOpenSub(item.id)}
              onClose={() => setOpenSub((current) => (current === item.id ? null : current))}
            />
          );
        }
        return (
          <MenuRow
            key={`item-${index}-${item.id}`}
            item={item}
            variant={variant}
            active={item.id === active}
            checked={checkedOf(item)}
            submenuOpen={undefined}
            rowRef={undefined}
            onChoose={() => onChoose(item)}
            onOpenSub={undefined}
          />
        );
      })}
    </>
  );
}

export function Menu({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const entries = parseMenuEntries(p["items"]);
  const variant: MenuVariant = p["variant"] === "dense" ? "dense" : "default";
  const active = str(p["active"]);
  const align = p["align"] === "end" ? "end" : "start";
  const disabled = p["disabled"] === true || typeof p["disabled"] === "string";

  const [askedOpen, askOpen] = useAsked<boolean>(p["open"]);
  const open = surface !== null && (askedOpen ?? p["open"] === true);
  const [askedChecks, askChecks] = useAsked<Readonly<Record<string, boolean>>>(checkedSignature(entries));
  const checkedOf = (item: MenuItem): boolean =>
    askedChecks !== undefined && Object.hasOwn(askedChecks, item.id)
      ? askedChecks[item.id] === true
      : item.checked === true;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) return;
    setAnchor({ rect: trigger.getBoundingClientRect(), align, trigger });
  }, [open, align]);

  const toggle = (): void => {
    if (surface === null || disabled) return;
    const next = !open;
    askOpen(next);
    surface.send({ ev: "toggle", id: node.id, open: next });
  };

  const choose = (item: MenuItem): void => {
    if (surface === null) return;
    const chosen = chosenMarks(entries, item, checkedOf);
    if (chosen !== undefined) askChecks(chosen.marks);
    surface.send({
      ev: "action",
      id: node.id,
      act: item.id,
      ...(chosen === undefined ? {} : { checked: chosen.checked }),
    });
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const closeOutside = (): void => {
    if (surface === null || !open) return;
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  return (
    <>
      <MenuTrigger p={p} open={open} triggerRef={triggerRef} onToggle={toggle} />
      {open && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={(reason) => {
            if (reason === "escape") {
              askOpen(false);
              return;
            }
            closeOutside();
          }}
          role="menu"
          className={MENU_PANEL[variant]}
        >
          <MenuList entries={entries} variant={variant} active={active} checkedOf={checkedOf} onChoose={choose} />
        </Popover>
      ) : null}
    </>
  );
}
