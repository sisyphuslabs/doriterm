import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { Popover, useAsked, type PopoverAnchor } from "../popover.tsx";
import { truncateText } from "../table/truncate.ts";
import { num, object, str } from "../props.ts";
import { type MenuItem, type MenuEntry, plainMenuItem } from "./menu-items.ts";
import { MENU_PANEL, MenuList } from "./menu.tsx";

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
    <nav aria-label="Breadcrumb" title={str(p["title"])} data-variant={variant} className="min-w-0">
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
