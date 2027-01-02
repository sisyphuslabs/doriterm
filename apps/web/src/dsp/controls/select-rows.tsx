import { cn } from "@doriface/ui";
import { Fragment, type ReactNode, useLayoutEffect, useRef } from "react";
import { Glyph, hasGlyph } from "../icons.tsx";
import { MarkedSelectText } from "./option-text.tsx";
import type { SelectGroup, SelectOption } from "./select-options.ts";

/** The options of an open select, one below the other, with the active one in view. */
export function SelectRows({
  options,
  groups,
  tab,
  value,
  active,
  query,
  search,
  quiet,
  small,
  wide,
  maxHeight,
  emptyText,
  iconFor,
  onPick,
}: {
  readonly options: readonly SelectOption[];
  readonly groups: readonly SelectGroup[];
  readonly tab: string | null;
  readonly value: string | undefined;
  readonly active: string | undefined;
  readonly query: string;
  readonly search: boolean;
  readonly quiet: boolean;
  readonly small: boolean;
  /** Beside the tabs: the rows keep a width of their own. */
  readonly wide: boolean;
  readonly maxHeight: string;
  readonly emptyText: string;
  readonly iconFor: (option: SelectOption) => string | undefined;
  readonly onPick: (option: SelectOption) => void;
}): ReactNode {
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const rows = rowsRef.current;
    const row = activeRowRef.current;
    if (rows === null || row === null) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < rows.scrollTop) rows.scrollTop = top;
    else if (bottom > rows.scrollTop + rows.clientHeight) rows.scrollTop = bottom - rows.clientHeight;
  }, [tab, active, options.length, small, search, quiet]);

  const visible = tab === null ? options : options.filter((option) => option.group === tab);
  const rows = visible.map((option, index) => {
    const previous = index > 0 ? visible[index - 1] : undefined;
    const header = tab === null && option.group !== undefined && option.group !== previous?.group;
    const icon = iconFor(option);
    const isCurrent = option.value === value;
    const isActive = option.value === active;
    return (
      <Fragment key={`${index}-${option.value}`}>
        {header ? (
          <div
            role="presentation"
            className="mi-sec sf-select-group px-2 py-1 text-[11px] font-medium text-muted-foreground"
          >
            {groups.find((group) => group.id === option.group)?.label ?? option.group}
          </div>
        ) : null}
        <div
          ref={isActive ? activeRowRef : undefined}
          role="option"
          data-i={index}
          aria-selected={isCurrent}
          aria-disabled={option.disabled || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(option)}
          className={cn(
            "sf-select-opt mi flex min-w-0 items-center gap-2 rounded-md px-2",
            small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
            option.disabled ? "cursor-default opacity-45" : "cursor-pointer hover:bg-muted",
            isActive && !option.disabled && "sel bg-muted",
            isCurrent && (quiet ? "cur bg-muted font-medium" : "cur"),
          )}
        >
          {quiet ? null : (
            <span
              className="mi-ck inline-flex w-4 shrink-0 items-center justify-center text-primary"
              aria-hidden="true"
            >
              {isCurrent ? <Glyph name="check" size={14} /> : null}
            </span>
          )}
          {icon !== undefined && hasGlyph(icon) ? (
            <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
              <Glyph name={icon} size={small ? 12 : 14} />
            </span>
          ) : null}
          <span className="sf-select-name min-w-0 flex-1 truncate">
            {search ? <MarkedSelectText text={option.label} query={query} /> : option.label}
          </span>
          {option.detail === undefined ? null : (
            <span className="sub min-w-0 max-w-[55%] truncate font-mono text-[11.5px] tabular-nums text-muted-foreground">
              {option.detail}
            </span>
          )}
        </div>
      </Fragment>
    );
  });

  return (
    <div
      ref={rowsRef}
      className={cn("sf-select-rows relative flex min-w-0 flex-col overflow-y-auto", wide && "min-w-64")}
      style={{ maxHeight }}
    >
      {visible.length === 0 ? (
        <div className="sf-select-empty px-2 py-1.5 text-muted-foreground">{emptyText}</div>
      ) : (
        rows
      )}
    </div>
  );
}
