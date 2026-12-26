import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { Popover, useAsked, type PopoverAnchor } from "./popover.tsx";
import { truncateText } from "./table-columns.ts";
import { type Json, num, object, str } from "./props.ts";

const labelFromId = (id: string): string => {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words === "" ? id : words.charAt(0).toUpperCase() + words.slice(1);
};

const KEY_GLYPHS: Readonly<Record<string, string>> = {
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  shift: "⇧",
  alt: "⌥",
  opt: "⌥",
  option: "⌥",
  ctrl: "⌃",
  control: "⌃",
  enter: "↵",
  return: "↵",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  esc: "⎋",
  escape: "⎋",
  tab: "⇥",
  space: "␣",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

const keyGlyph = (key: string): string => KEY_GLYPHS[key.toLowerCase()] ?? key;

export function keysText(keys: unknown): string | undefined {
  if (typeof keys === "string") return keys === "" ? undefined : keyGlyph(keys);
  if (!Array.isArray(keys)) return undefined;
  const parts = keys.map((key) => keyGlyph(String(key))).filter((part) => part !== "");
  return parts.length === 0 ? undefined : parts.join("");
}

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string | undefined;
  readonly keys: string | undefined;
  readonly detail: string | undefined;
  readonly checked: boolean | undefined;
  readonly radio: string | undefined;
  readonly disabled: boolean | string;
  readonly danger: boolean;
  readonly items: readonly MenuEntry[] | undefined;
}

export type MenuEntry =
  | { readonly kind: "separator" }
  | { readonly kind: "header"; readonly label: string }
  | { readonly kind: "item"; readonly item: MenuItem };

function menuItem(record: Json, id: string, items: readonly MenuEntry[] | undefined): MenuItem {
  const checked = typeof record["checked"] === "boolean" ? record["checked"] : undefined;
  const radioRaw = str(record["radio"]);
  const radio = radioRaw === "" ? undefined : radioRaw;
  const disabledRaw = record["disabled"];
  const disabled = disabledRaw === true ? true : typeof disabledRaw === "string" ? disabledRaw : false;
  return {
    id,
    label: str(record["label"]) ?? labelFromId(id),
    icon: str(record["icon"]),
    keys: keysText(record["keys"]),
    detail: str(record["detail"]),
    checked,
    radio,
    disabled,
    danger: record["danger"] === true,
    items,
  };
}

export function parseMenuEntries(value: unknown): readonly MenuEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: MenuEntry[] = [];
  for (const raw of value) {
    if (raw === "-") {
      entries.push({ kind: "separator" });
      continue;
    }
    if (typeof raw === "string") {
      if (raw !== "") entries.push({ kind: "item", item: menuItem({}, raw, undefined) });
      continue;
    }
    const record = object(raw);
    if (record === undefined || record["hidden"] === true) continue;
    const header = str(record["header"]);
    if (header !== undefined) {
      entries.push({ kind: "header", label: header });
      continue;
    }
    const id = str(record["id"]);
    if (id === undefined || id === "") continue;
    const sub = parseMenuEntries(record["items"]);
    entries.push({ kind: "item", item: menuItem(record, id, sub.length > 0 ? sub : undefined) });
  }
  return entries;
}

function plainMenuItem(id: string, label: string, icon: string | undefined): MenuItem {
  return {
    id,
    label,
    icon,
    keys: undefined,
    detail: undefined,
    checked: undefined,
    radio: undefined,
    disabled: false,
    danger: false,
    items: undefined,
  };
}

function allMenuItems(entries: readonly MenuEntry[]): MenuItem[] {
  const out: MenuItem[] = [];
  const walk = (list: readonly MenuEntry[]): void => {
    for (const entry of list) {
      if (entry.kind !== "item") continue;
      out.push(entry.item);
      if (entry.item.items !== undefined) walk(entry.item.items);
    }
  };
  walk(entries);
  return out;
}

function checkedSignature(entries: readonly MenuEntry[]): string {
  return allMenuItems(entries)
    .filter((item) => item.checked !== undefined)
    .map((item) => `${item.id}:${item.checked === true ? "1" : "0"}`)
    .join("|");
}

function containsActive(entries: readonly MenuEntry[], active: string | undefined): boolean {
  if (active === undefined) return false;
  for (const entry of entries) {
    if (entry.kind !== "item") continue;
    if (entry.item.id === active) return true;
    if (entry.item.items !== undefined && containsActive(entry.item.items, active)) return true;
  }
  return false;
}

type MenuVariant = "default" | "dense";

const MENU_PANEL: Readonly<Record<MenuVariant, string>> = {
  default: "min-w-40 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg",
  dense: "min-w-40 rounded-lg border border-border bg-popover p-1 text-[12.5px] shadow-lg",
};

function menuLead(item: MenuItem, checked: boolean, size: number): ReactNode {
  if (item.radio !== undefined) {
    if (checked) return <span className="inline-block size-1.5 rounded-full bg-current" />;
    return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
  }
  if (item.checked !== undefined) {
    if (checked) return <Glyph name="check" size={size} />;
    return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
  }
  return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
}

function MenuRow({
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
  const iconSize = dense ? 12 : 14;
  const click = (): void => {
    if (off) return;
    if (onOpenSub !== undefined) onOpenSub();
    else onChoose();
  };
  return (
    <div
      ref={rowRef}
      role={item.radio !== undefined ? "menuitemradio" : item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
      data-act={item.id}
      aria-checked={item.radio !== undefined || item.checked !== undefined ? checked : undefined}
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
      {rich ? (
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-md bg-muted",
            dense ? "size-6" : "size-8",
            item.danger && "bg-destructive/10",
          )}
        >
          {menuLead(item, checked, iconSize)}
        </span>
      ) : (
        <span className={cn("flex shrink-0 items-center justify-center", dense ? "w-3.5" : "w-4")}>
          {menuLead(item, checked, iconSize)}
        </span>
      )}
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

function MenuList({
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
  const text = str(p["text"]);
  const icon = str(p["icon"]);
  const title = str(p["title"]);
  const triggerVariant = p["trigger"] === "quiet" || p["trigger"] === "primary" ? p["trigger"] : "default";
  const size = p["size"] === "sm" ? "sm" : "md";
  const caret = p["caret"] === true;
  const disabledReason = typeof p["disabled"] === "string" ? p["disabled"] : undefined;
  const disabled = p["disabled"] === true || disabledReason !== undefined;
  const iconOnly = text === undefined;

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
    const isCheck = item.checked !== undefined || item.radio !== undefined;
    let nextChecked: boolean | undefined;
    if (isCheck) {
      const next: Record<string, boolean> = {};
      const items = allMenuItems(entries);
      if (item.radio !== undefined) {
        nextChecked = true;
        for (const other of items) {
          if (other.radio === item.radio) next[other.id] = other.id === item.id;
          else if (other.checked !== undefined || other.radio !== undefined) next[other.id] = checkedOf(other);
        }
      } else {
        nextChecked = !checkedOf(item);
        for (const other of items) {
          if (other.checked !== undefined || other.radio !== undefined) {
            next[other.id] = other.id === item.id ? nextChecked : checkedOf(other);
          }
        }
      }
      askChecks(next);
    }
    surface.send({
      ev: "action",
      id: node.id,
      act: item.id,
      ...(nextChecked === undefined ? {} : { checked: nextChecked }),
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
      <button
        ref={triggerRef}
        type="button"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={iconOnly ? (title ?? "Menu") : undefined}
        aria-disabled={disabled || undefined}
        title={disabledReason ?? title}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium transition-colors duration-150 motion-reduce:transition-none",
          size === "sm" ? "h-[22px] px-2 text-xs" : "h-7 px-2.5 text-[12.5px]",
          iconOnly && (size === "sm" ? "w-[22px] justify-center px-0" : "w-7 justify-center px-0"),
          triggerVariant === "default" && "border border-border bg-card text-foreground hover:bg-muted",
          triggerVariant === "quiet" && "text-muted-foreground hover:bg-muted hover:text-foreground",
          triggerVariant === "primary" && "bg-primary text-primary-foreground hover:bg-primary/90",
          disabled ? "cursor-default opacity-50" : "cursor-pointer",
        )}
      >
        {icon === undefined ? (
          iconOnly ? (
            <Glyph name="more" size={size === "sm" ? 12 : 14} />
          ) : null
        ) : (
          <Glyph name={icon} size={size === "sm" ? 12 : 14} />
        )}
        {text === undefined ? null : <span className="truncate">{text}</span>}
        {caret ? (
          <Glyph
            name="chev"
            size={12}
            className={cn(
              "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        ) : null}
      </button>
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

interface NavSub {
  readonly id: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
}

interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string | undefined;
  readonly count: string | undefined;
  readonly subs: readonly NavSub[];
}

const detailText = (value: unknown): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;

const countText = (value: unknown): string | undefined =>
  typeof value === "string"
    ? value === ""
      ? undefined
      : value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

export function parseNavItems(value: unknown): readonly NavItem[] {
  if (!Array.isArray(value)) return [];
  const items: NavItem[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const id = str(record["id"]);
    if (id === undefined || id === "") continue;
    const subs: NavSub[] = [];
    if (Array.isArray(record["items"])) {
      for (const rawSub of record["items"]) {
        const subRecord = object(rawSub);
        if (subRecord === undefined) continue;
        const subId = str(subRecord["id"]);
        if (subId === undefined || subId === "") continue;
        subs.push({
          id: subId,
          label: str(subRecord["label"]) ?? subId,
          detail: detailText(subRecord["detail"]),
          icon: str(subRecord["icon"]),
        });
      }
    }
    items.push({
      id,
      label: str(record["label"]) ?? id,
      icon: str(record["icon"]),
      count: countText(record["count"]),
      subs,
    });
  }
  return items;
}

type NavVariant = "pills" | "links";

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
  const [ink, setInk] = useState<{ readonly left: number; readonly width: number } | null>(null);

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

  useLayoutEffect(() => {
    if (variant !== "links") {
      setInk(null);
      return;
    }
    const bar = barRef.current;
    const item = activeItemId === undefined ? undefined : itemRefs.current.get(activeItemId);
    if (bar === null || item === undefined) {
      setInk(null);
      return;
    }
    const measure = (): void => {
      const barRect = bar.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      const next = { left: itemRect.left - barRect.left, width: itemRect.width };
      setInk((prev) =>
        prev !== null && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5 ? prev : next,
      );
    };
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(item);
    return () => observer.disconnect();
  }, [variant, activeItemId, itemsKey]);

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

  const panelWidth =
    variant === "links" && anchor !== null && "rect" in anchor
      ? { width: anchor.rect.right - anchor.rect.left }
      : undefined;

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
        {items.map((item) => {
          const itemActive = item.id === activeItemId;
          const itemOpen = openItem?.id === item.id;
          const hasSubs = item.subs.length > 0;
          return (
            <div
              key={item.id}
              ref={itemRef(item.id)}
              role="menuitem"
              data-item={item.id}
              aria-current={itemActive ? "page" : undefined}
              aria-haspopup={hasSubs ? "menu" : undefined}
              aria-expanded={hasSubs ? itemOpen : undefined}
              onClick={() => clickItem(item)}
              onMouseDown={(event) => event.preventDefault()}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none",
                variant === "links"
                  ? cn(
                      "relative h-9 px-2.5 text-muted-foreground hover:text-foreground",
                      itemActive && "text-foreground",
                    )
                  : cn(
                      "h-[26px] rounded-[11px] px-2.5",
                      itemActive
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    ),
              )}
            >
              {item.icon === undefined ? null : <Glyph name={item.icon} size={14} className="shrink-0" />}
              <span className="min-w-0 truncate">{item.label}</span>
              {item.count === undefined ? null : (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10.5px] font-medium tabular-nums",
                    itemActive ? "bg-primary/15 text-primary" : "bg-foreground/10 text-muted-foreground",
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
                    itemOpen && "rotate-180",
                  )}
                />
              ) : null}
            </div>
          );
        })}
        {variant === "links" && ink !== null ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-primary transition-[transform,width] duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(${ink.left}px)`, width: ink.width }}
          />
        ) : null}
      </div>
      {openItem !== undefined && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={() => askOpen(null)}
          role="menu"
          label={openItem.label}
          style={panelWidth}
          className={cn(
            variant === "links"
              ? "grid grid-cols-2 gap-1 rounded-xl border border-border bg-popover p-2 shadow-lg"
              : "min-w-44 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg",
          )}
        >
          {variant === "links"
            ? openItem.subs.map((sub) => {
                const subActive = sub.id === active;
                return (
                  <div
                    key={sub.id}
                    role="menuitem"
                    data-sub={sub.id}
                    aria-current={subActive ? "page" : undefined}
                    onClick={() => pickSub(sub)}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "group flex w-[236px] max-w-full cursor-pointer items-start gap-2.5 rounded-lg p-2 text-left transition-colors duration-150 motion-reduce:transition-none",
                      subActive ? "bg-muted" : "hover:bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 motion-reduce:transition-none",
                        subActive
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground group-hover:bg-primary/15 group-hover:text-primary",
                      )}
                    >
                      {sub.icon === undefined ? null : <Glyph name={sub.icon} size={16} />}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[13px] font-medium text-foreground">{sub.label}</span>
                      {sub.detail === undefined ? null : (
                        <span className="truncate text-xs text-muted-foreground">{sub.detail}</span>
                      )}
                    </span>
                  </div>
                );
              })
            : openItem.subs.map((sub) => {
                const subActive = sub.id === active;
                return (
                  <div
                    key={sub.id}
                    role="menuitem"
                    data-sub={sub.id}
                    aria-current={subActive ? "page" : undefined}
                    onClick={() => pickSub(sub)}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px]",
                      subActive ? "bg-muted font-medium text-foreground" : "text-foreground hover:bg-muted",
                    )}
                  >
                    {sub.icon === undefined ? null : <Glyph name={sub.icon} size={14} className="shrink-0" />}
                    <span className="min-w-0 truncate">{sub.label}</span>
                    {sub.detail === undefined ? null : (
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{sub.detail}</span>
                    )}
                    {subActive ? (
                      <Glyph
                        name="check"
                        size={12}
                        className={cn("shrink-0 text-primary", sub.detail === undefined && "ml-auto")}
                      />
                    ) : null}
                  </div>
                );
              })}
        </Popover>
      ) : null}
    </div>
  );
}

interface Crumb {
  readonly key: string;
  readonly id: string | number;
  readonly label: string;
  readonly icon: string | undefined;
  readonly href: string | undefined;
}

function parseCrumbs(value: unknown): readonly Crumb[] {
  if (!Array.isArray(value)) return [];
  const crumbs: Crumb[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const rawId = record["id"];
    const id =
      typeof rawId === "string" && rawId !== ""
        ? rawId
        : typeof rawId === "number" && Number.isFinite(rawId)
          ? rawId
          : undefined;
    if (id === undefined) continue;
    crumbs.push({
      key: String(id),
      id,
      label: str(record["label"]) ?? String(id),
      icon: str(record["icon"]),
      href: str(record["href"]),
    });
  }
  return crumbs;
}

export interface CrumbFold<T> {
  readonly before: readonly T[];
  readonly folded: readonly T[];
  readonly after: readonly T[];
}

export function foldCrumbs<T>(items: readonly T[], max: unknown): CrumbFold<T> {
  const count = items.length;
  const limit = num(max);
  if (limit === undefined || limit <= 0) return { before: items, folded: [], after: [] };
  const whole = Math.floor(limit);
  if (whole <= 0 || count <= whole) return { before: items, folded: [], after: [] };
  if (whole === 1) return { before: [], folded: items.slice(0, count - 1), after: items.slice(count - 1) };
  const afterCount = whole - 1;
  return {
    before: items.slice(0, 1),
    folded: items.slice(1, count - afterCount),
    after: items.slice(count - afterCount),
  };
}

const CRUMB_CHARS = 29;

function CrumbSeparator({ variant }: { readonly variant: "chevron" | "path" }): ReactNode {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center px-0.5 text-dim">
      {variant === "path" ? "/" : <Glyph name="chev-r" size={12} />}
    </span>
  );
}

function CrumbButton({
  crumb,
  current,
  active,
  variant,
  onSelect,
}: {
  readonly crumb: Crumb;
  readonly current: boolean;
  readonly active: boolean;
  readonly variant: "chevron" | "path";
  readonly onSelect: (event: MouseEvent) => void;
}): ReactNode {
  const shown = truncateText(crumb.label, CRUMB_CHARS, "middle");
  const classes = cn(
    "inline-flex h-6 max-w-[220px] min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors duration-150 motion-reduce:transition-none",
    variant === "path" && "font-mono text-[12.5px]",
    current
      ? cn("font-medium text-foreground", variant === "path" && "font-semibold")
      : cn(
          "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
          variant === "path" && "hover:bg-muted/60",
          active && (variant === "path" ? "bg-muted/60" : "bg-muted"),
          "active:scale-[0.97] motion-reduce:active:scale-100",
        ),
  );
  const content = (
    <>
      {variant === "chevron" && crumb.icon !== undefined ? (
        <Glyph name={crumb.icon} size={14} className="shrink-0" />
      ) : null}
      <span className="min-w-0 truncate" title={crumb.label}>
        {shown}
      </span>
    </>
  );
  if (crumb.href !== undefined) {
    return (
      <a
        href={crumb.href}
        data-href={crumb.href}
        data-item={crumb.key}
        aria-current={current ? "page" : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onSelect}
        className={classes}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      data-item={crumb.key}
      aria-current={current ? "page" : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={classes}
    >
      {content}
    </button>
  );
}

const neverChecked = (): boolean => false;

export function Breadcrumb({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: "chevron" | "path" = p["variant"] === "path" ? "path" : "chevron";
  const crumbs = parseCrumbs(p["items"]);
  const fold = foldCrumbs(crumbs, p["max"]);
  const last = crumbs.at(-1);
  const active = str(p["active"]);
  const [askedOpen, askOpen] = useAsked<boolean>(p["open"]);
  const open = surface !== null && (askedOpen ?? p["open"] === true);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);

  useLayoutEffect(() => {
    if (!open || fold.folded.length === 0) {
      setAnchor(null);
      return;
    }
    const chip = chipRef.current;
    if (chip === null) return;
    setAnchor({ rect: chip.getBoundingClientRect(), trigger: chip });
  }, [open, fold.folded.length]);

  const foldedEntries: readonly MenuEntry[] = fold.folded.map((crumb) => ({
    kind: "item",
    item: plainMenuItem(crumb.key, crumb.label, crumb.icon),
  }));
  const foldedByKey = new Map(fold.folded.map((crumb) => [crumb.key, crumb]));

  const selectCrumb = (crumb: Crumb, event: MouseEvent): void => {
    if (event.metaKey && crumb.href !== undefined) return;
    event.preventDefault();
    if (surface === null || crumb === last) return;
    surface.send({ ev: "select", id: node.id, item: crumb.id });
  };

  const selectFolded = (item: MenuItem): void => {
    const crumb = foldedByKey.get(item.id);
    if (crumb !== undefined && surface !== null) {
      surface.send({ ev: "select", id: node.id, item: crumb.id });
    }
    askOpen(false);
  };

  const visible: ReactNode[] = [];
  const pushCrumb = (crumb: Crumb, key: string): void => {
    visible.push(
      <li key={key} className="flex min-w-0 items-center" style={crumb === last ? { flexShrink: 0.2 } : undefined}>
        {visible.length === 0 ? null : <CrumbSeparator variant={variant} />}
        <CrumbButton
          crumb={crumb}
          current={crumb === last}
          active={active !== undefined && crumb.key === active && crumb !== last}
          variant={variant}
          onSelect={(event) => selectCrumb(crumb, event)}
        />
      </li>,
    );
  };
  fold.before.forEach((crumb, index) => pushCrumb(crumb, `before-${index}-${crumb.key}`));
  if (fold.folded.length > 0) {
    visible.push(
      <li key="fold" className="flex min-w-0 items-center">
        {visible.length === 0 ? null : <CrumbSeparator variant={variant} />}
        <button
          ref={chipRef}
          type="button"
          tabIndex={-1}
          data-more={fold.folded.length}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${fold.folded.length} more crumbs`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (surface === null) return;
            askOpen(!open);
          }}
          className={cn(
            "inline-flex h-[22px] w-7 shrink-0 items-center justify-center rounded-md text-[13px] transition-colors duration-150 motion-reduce:transition-none",
            variant === "path" && "font-mono text-[12.5px]",
            open
              ? "bg-muted text-foreground"
              : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          …
        </button>
      </li>,
    );
  }
  fold.after.forEach((crumb, index) => pushCrumb(crumb, `after-${index}-${crumb.key}`));

  return (
    <nav role="navigation" aria-label="Breadcrumb" title={str(p["title"])} data-variant={variant} className="min-w-0">
      <ol className="flex min-w-0 items-center">{visible}</ol>
      {open && anchor !== null && fold.folded.length > 0 ? (
        <Popover
          anchor={anchor}
          onClose={() => askOpen(false)}
          role="menu"
          className={MENU_PANEL[variant === "path" ? "dense" : "default"]}
        >
          <MenuList
            entries={foldedEntries}
            variant={variant === "path" ? "dense" : "default"}
            active={active}
            checkedOf={neverChecked}
            onChoose={selectFolded}
          />
        </Popover>
      ) : null}
    </nav>
  );
}

export function pagerPageCount(pages: unknown, total: unknown, size: unknown): number {
  const given = num(pages);
  if (given !== undefined && given > 0) return Math.max(1, Math.floor(given));
  const count = num(total);
  const per = num(size);
  if (count !== undefined && per !== undefined && per > 0) {
    return Math.max(1, Math.ceil(Math.max(count, 0) / per));
  }
  return 1;
}

export function clampPage(page: unknown, pageCount: number): number {
  const count = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const value = num(page);
  if (value === undefined) return 1;
  const whole = Math.trunc(value);
  if (whole < 1) return 1;
  return Math.min(whole, count);
}

export type PageSlot = number | "gap";

export function pageWindow(page: number, pageCount: number): readonly PageSlot[] {
  const count = Math.max(1, Math.floor(pageCount));
  const current = clampPage(page, count);
  if (count <= 7) return Array.from({ length: count }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "gap", count];
  if (current >= count - 3) return [1, "gap", count - 4, count - 3, count - 2, count - 1, count];
  return [1, "gap", current - 1, current, current + 1, "gap", count];
}

export interface PagerRange {
  readonly start: number;
  readonly end: number;
}

export function pagerRange(
  page: number,
  pageCount: number,
  total: unknown,
  size: unknown,
  pages: unknown,
): PagerRange | undefined {
  const rawTotal = num(total);
  if (rawTotal === undefined) return undefined;
  const count = Math.max(0, Math.floor(rawTotal));
  if (count === 0) return { start: 0, end: 0 };
  const perSize = num(size);
  const perPages = num(pages);
  const per =
    perSize !== undefined && perSize > 0
      ? Math.max(1, Math.floor(perSize))
      : perPages !== undefined && perPages > 0
        ? Math.max(1, Math.ceil(count / Math.max(1, Math.floor(perPages))))
        : count;
  const current = clampPage(page, pageCount);
  const start = Math.min((current - 1) * per + 1, count);
  const end = Math.min(current * per, count);
  return { start, end };
}

export interface MoreState {
  readonly done: boolean;
  readonly offer: number | undefined;
  readonly left: number | undefined;
  readonly pagesLeft: number | undefined;
}

export function moreState(page: number, pageCount: number, total: unknown, size: unknown, pages: unknown): MoreState {
  const current = clampPage(page, pageCount);
  const rawTotal = num(total);
  const rawSize = num(size);
  const rawPages = num(pages);
  const pagesLeft = rawPages !== undefined && rawPages > 0 ? Math.max(0, Math.floor(rawPages) - current) : undefined;
  if (rawTotal !== undefined) {
    const count = Math.max(0, Math.floor(rawTotal));
    if (rawSize !== undefined && rawSize > 0) {
      const per = Math.max(1, Math.floor(rawSize));
      const left = Math.max(0, count - current * per);
      if (left === 0) return { done: true, offer: undefined, left: 0, pagesLeft };
      return { done: false, offer: Math.min(per, left), left, pagesLeft };
    }
    return { done: false, offer: undefined, left: undefined, pagesLeft };
  }
  if (pagesLeft !== undefined && pagesLeft === 0) {
    return { done: true, offer: undefined, left: undefined, pagesLeft };
  }
  const offer = rawSize !== undefined && rawSize > 0 ? Math.max(1, Math.floor(rawSize)) : undefined;
  return { done: false, offer, left: undefined, pagesLeft };
}

const formatCount = (value: number): string => Math.round(value).toLocaleString("en-US");

function Ring(): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}

function StepButton({
  dir,
  disabled,
  onClick,
}: {
  readonly dir: "prev" | "next";
  readonly disabled: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      role="button"
      tabIndex={-1}
      aria-label={dir === "prev" ? "Previous page" : "Next page"}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-150 motion-reduce:transition-none",
        disabled
          ? "cursor-default text-dim"
          : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Glyph name={dir === "prev" ? "back" : "chev-r"} size={14} />
    </button>
  );
}

function RangeLabel({
  page,
  pageCount,
  total,
  size,
  pages,
  label,
  loading,
}: {
  readonly page: number;
  readonly pageCount: number;
  readonly total: unknown;
  readonly size: unknown;
  readonly pages: unknown;
  readonly label: string | undefined;
  readonly loading: boolean;
}): ReactNode {
  const range = pagerRange(page, pageCount, total, size, pages);
  const content =
    range === undefined ? (
      <span className="tabular-nums">
        <span className="text-muted-foreground">Page</span>{" "}
        <span className="font-medium text-foreground">{formatCount(page)}</span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(pageCount)}</span>
      </span>
    ) : range.start === 0 && range.end === 0 ? (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">0</span> <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">0</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    ) : (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">
          {formatCount(range.start)}–{formatCount(range.end)}
        </span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(num(total) ?? 0)}</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {content}
      {loading ? <Ring /> : null}
    </span>
  );
}

type PagerVariant = "range" | "pages" | "more";

export function Pager({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: PagerVariant = p["variant"] === "pages" ? "pages" : p["variant"] === "more" ? "more" : "range";
  const pageCount = pagerPageCount(p["pages"], p["total"], p["size"]);
  const [askedPage, askPage] = useAsked<number>(p["page"]);
  const rawPage = askedPage ?? num(p["page"]) ?? 1;
  const page = clampPage(rawPage, pageCount);
  const loading = p["loading"] === true;
  const label = str(p["label"]);
  const aria = str(p["aria"]);
  const title = str(p["title"]);

  const goTo = (target: number): void => {
    if (surface === null) return;
    const next = clampPage(target, pageCount);
    if (next === page) return;
    askPage(next);
    surface.send({ ev: "change", id: node.id, value: next });
  };

  if (variant === "more") {
    const state = moreState(page, pageCount, p["total"], p["size"], p["pages"]);
    const doneText =
      num(p["total"]) === undefined
        ? `All${label === undefined ? "" : ` ${label}`} shown`
        : `All ${formatCount(num(p["total"]) ?? 0)}${label === undefined ? "" : ` ${label}`} shown`;
    const showText =
      state.offer === undefined
        ? `Show more${label === undefined ? "" : ` ${label}`}`
        : `Show ${formatCount(state.offer)} more${label === undefined ? "" : ` ${label}`}`;
    const leftText =
      state.left !== undefined
        ? `${formatCount(state.left)} left`
        : state.pagesLeft !== undefined && state.pagesLeft > 0
          ? `${formatCount(state.pagesLeft)} page${state.pagesLeft === 1 ? "" : "s"} left`
          : undefined;
    const inert = state.done || loading || surface === null;
    return (
      <div
        role="button"
        aria-disabled={inert || undefined}
        aria-busy={loading || undefined}
        aria-label={aria}
        title={title}
        data-variant="more"
        onMouseDown={(event) => event.preventDefault()}
        onClick={
          inert
            ? undefined
            : () => {
                surface.send({ ev: "action", id: node.id, act: "more" });
              }
        }
        className={cn(
          "flex min-w-0 items-center justify-center gap-2 border-t border-border pt-2 text-[13px]",
          inert ? "cursor-default" : "group cursor-pointer",
        )}
      >
        {state.done ? (
          <span className="text-muted-foreground">{doneText}</span>
        ) : (
          <span
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg px-3 font-medium text-primary transition-colors duration-150 motion-reduce:transition-none",
              !inert && "group-hover:bg-primary/10",
            )}
          >
            {loading ? <Ring /> : null}
            <span>{loading ? "Loading…" : showText}</span>
            {loading ? null : <Glyph name="chev" size={12} />}
          </span>
        )}
        {!state.done && leftText !== undefined ? (
          <span className="text-muted-foreground tabular-nums">· {leftText}</span>
        ) : null}
      </div>
    );
  }

  const goPrev = (): void => goTo(page - 1);
  const goNext = (): void => goTo(page + 1);

  if (variant === "pages") {
    const slots = pageWindow(page, pageCount);
    const slotWidth = `calc(${String(pageCount).length}ch + 1.25rem)`;
    return (
      <nav
        role="navigation"
        aria-label={aria ?? "Pagination"}
        aria-busy={loading || undefined}
        title={title}
        data-variant="pages"
        className="flex min-w-0 flex-wrap items-center justify-center gap-1 text-[13px]"
      >
        <StepButton dir="prev" disabled={page <= 1} onClick={goPrev} />
        {slots.map((slot, index) =>
          slot === "gap" ? (
            <span
              key={`gap-${index}`}
              aria-hidden="true"
              className="inline-flex h-7 items-center justify-center text-muted-foreground tabular-nums"
              style={{ width: slotWidth }}
            >
              …
            </span>
          ) : (
            <button
              key={slot}
              type="button"
              role="button"
              tabIndex={-1}
              aria-label={`Page ${slot}`}
              aria-current={slot === page ? "page" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={slot === page ? undefined : () => goTo(slot)}
              className={cn(
                "inline-flex h-7 items-center justify-center rounded-md tabular-nums transition-colors duration-150 motion-reduce:transition-none",
                slot === page
                  ? "bg-primary/15 font-medium text-primary ring-1 ring-primary/25"
                  : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              style={{ width: slotWidth }}
            >
              {slot === page && loading ? <Ring /> : formatCount(slot)}
            </button>
          ),
        )}
        <StepButton dir="next" disabled={page >= pageCount} onClick={goNext} />
      </nav>
    );
  }

  return (
    <nav
      role="navigation"
      aria-label={aria ?? "Pagination"}
      aria-busy={loading || undefined}
      title={title}
      data-variant="range"
      className="flex min-w-0 items-center justify-between gap-3 text-[13px]"
    >
      <RangeLabel
        page={page}
        pageCount={pageCount}
        total={p["total"]}
        size={p["size"]}
        pages={p["pages"]}
        label={label}
        loading={loading}
      />
      <div className="inline-flex shrink-0 items-center rounded-lg border border-border">
        <StepButton dir="prev" disabled={page <= 1} onClick={goPrev} />
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <StepButton dir="next" disabled={page >= pageCount} onClick={goNext} />
      </div>
    </nav>
  );
}
