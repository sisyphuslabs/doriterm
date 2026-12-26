import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { MeterBar } from "./kinds-motion.tsx";
import { Popover, useAsked } from "./popover.tsx";
import { records, Spans, spansText, TONE_FILL, TONES } from "./spans.tsx";
import {
  cellCharacterWidth,
  columnGrow,
  columnMaxChars,
  columnPriority,
  enabledRowIds,
  GROW_FLOOR_CHARS,
  naturalWidth,
  neededWidth,
  rowCopyText,
  rowDisabled,
  pickAfterClick,
  trackWidths,
  truncateOf,
  truncateValue,
  visibleColumns,
  type Truncate,
} from "./table-columns.ts";
import { type Json, num, object, str, strings } from "./props.ts";

const ALIGN: Readonly<Record<string, string>> = { center: "text-center", end: "text-right" };

const CHECK_COLUMN_WIDTH = 32;
const GROW_FLOOR_PX = naturalWidth(GROW_FLOOR_CHARS);
const COPY_ROW = "Copy row";

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

interface Sort {
  readonly col: string;
  readonly dir: "asc" | "desc";
}

interface RowMenuState {
  readonly rowId: string;
  readonly row: Json;
  readonly x: number;
  readonly y: number;
}

function sortOf(value: unknown): Sort | undefined {
  const json = object(value);
  const col = str(json?.["col"]);
  return col === undefined ? undefined : { col, dir: json?.["dir"] === "desc" ? "desc" : "asc" };
}

function copyText(text: string): void {
  const host =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as { readonly clipboard?: { writeText(value: string): Promise<void> } | undefined });
  if (host?.clipboard !== undefined) {
    void host.clipboard.writeText(text).catch(() => undefined);
    return;
  }
  if (typeof document === "undefined") return;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function Spark({ spark }: { readonly spark: Json }): ReactNode {
  const values = Array.isArray(spark["values"])
    ? spark["values"].filter((v): v is number => typeof v === "number")
    : [];
  const low = num(spark["min"]) ?? Math.min(...values);
  const high = num(spark["max"]) ?? Math.max(...values);
  const span = high - low === 0 ? 1 : high - low;
  const points = values
    .map(
      (value, at) => `${values.length < 2 ? 0 : (at / (values.length - 1)) * 64},${15 - ((value - low) / span) * 14}`,
    )
    .join(" ");
  return (
    <svg
      width="64"
      height="16"
      viewBox="0 0 64 16"
      role="img"
      aria-label={str(spark["title"])}
      className={TONES[str(spark["tone"]) ?? "accent"]}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function CellButton({ button, onAct }: { readonly button: Json; readonly onAct: (act: string) => void }): ReactNode {
  return (
    <button
      type="button"
      disabled={button["disabled"] === true}
      onClick={(event) => {
        event.stopPropagation();
        onAct(str(button["act"]) ?? "click");
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium disabled:opacity-50",
        button["variant"] === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
      )}
    >
      {str(button["icon"]) === undefined ? null : <Glyph name={str(button["icon"])} size={12} />}
      {str(button["text"])}
    </button>
  );
}

function CutSpans({
  value,
  truncate,
  maxChars,
}: {
  readonly value: unknown;
  readonly truncate: Truncate;
  readonly maxChars: number | undefined;
}): ReactNode {
  const shown = truncate === "end" || maxChars === undefined ? value : truncateValue(value, maxChars, truncate);
  return <Spans value={shown} />;
}

function Cell({
  value,
  onAct,
  truncate,
  maxChars,
}: {
  readonly value: unknown;
  readonly onAct: (act: string) => void;
  readonly truncate: Truncate;
  readonly maxChars: number | undefined;
}): ReactNode {
  const cell = object(value);
  if (cell === undefined) {
    if (typeof value === "string" || Array.isArray(value)) {
      return <CutSpans value={value} truncate={truncate} maxChars={maxChars} />;
    }
    return value === undefined ? null : String(value);
  }
  const badge = object(cell["badge"]);
  const button = object(cell["button"]);
  const spark = object(cell["spark"]);
  const meter = object(cell["meter"]);
  if (badge !== undefined) {
    return (
      <span
        title={str(badge["title"])}
        className={cn("inline-block rounded-full border border-border px-2 text-xs", TONES[str(badge["tone"]) ?? ""])}
      >
        <CutSpans value={badge["text"]} truncate={truncate} maxChars={maxChars} />
      </span>
    );
  }
  if (button !== undefined) return <CellButton button={button} onAct={onAct} />;
  if (spark !== undefined) return <Spark spark={spark} />;
  if (meter !== undefined) return <MeterBar meter={meter} />;
  const dot = str(cell["dot"]);
  const icon = str(cell["icon"]);
  const markRoom =
    maxChars === undefined ? undefined : Math.max(0, maxChars - (dot === undefined && icon === undefined ? 0 : 3));
  return (
    <span title={str(cell["title"])} className="inline-flex min-w-0 items-center gap-1.5">
      {dot === undefined ? null : <span className={cn("size-1.5 shrink-0 rounded-full", TONE_FILL[dot])} />}
      {dot === undefined && icon !== undefined ? (
        <Glyph name={icon} size={12} className={TONES[str(cell["tone"]) ?? ""]} />
      ) : null}
      <span className="min-w-0 overflow-hidden">
        <CutSpans value={cell["text"]} truncate={truncate} maxChars={markRoom} />
      </span>
    </span>
  );
}

function Check({
  checked,
  disabled,
  mixed,
  label,
  onChange,
}: {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly mixed?: boolean;
  readonly label: string;
  readonly onChange: () => void;
}): ReactNode {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      ref={(box) => {
        if (box !== null) box.indeterminate = mixed === true;
      }}
      onClick={(event) => event.stopPropagation()}
      onChange={onChange}
      className="size-3.5 accent-primary"
    />
  );
}

export function Table({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const cols = records(p["cols"]);
  const rows = records(p["rows"]);
  const enabledIds = enabledRowIds(rows);
  const selectable = p["selectable"] === true;
  const multi = p["multi"] === true;
  const checks = multi && p["variant"] !== "bar";
  const [askedPicks, askPicks] = useAsked<readonly string[]>(p["picked"]);
  const picked = askedPicks ?? strings(p["picked"]);
  const pickedSet = new Set(picked);
  const [askedSort, askSort] = useAsked<Sort>(p["sort"]);
  const sort = askedSort ?? sortOf(p["sort"]);
  const anchorRef = useRef<string | null>(null);
  const [menu, setMenu] = useState<RowMenuState | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState<number | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;
    const fit = (width: number): void => {
      if (width > 0) setAvailable(width);
    };
    fit(host.getBoundingClientRect().width);
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? host.getBoundingClientRect().width;
      fit(width);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const send = (event: Json): void => surface?.send({ id: node.id, ...event });
  const change = (next: readonly string[]): void => {
    askPicks(next);
    send({ ev: "change", value: next });
  };
  const rowClick = (row: string, event: MouseEvent): void => {
    if (multi) {
      const next = pickAfterClick(rows, picked, anchorRef.current, row, event.shiftKey);
      anchorRef.current = row;
      change(next);
    }
    if (selectable) send({ ev: "select", item: row });
  };
  const sortBy = (col: string): void => {
    const dir = sort?.col === col && sort.dir === "asc" ? "desc" : "asc";
    askSort({ col, dir });
    send({ ev: "action", act: "sort", value: { col, dir } });
  };
  const openRowMenu = (rowId: string, row: Json, event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ rowId, row, x: event.clientX, y: event.clientY });
  };
  const chooseMenu = (state: RowMenuState, act: string): void => {
    setMenu(null);
    send({ ev: "action", act, item: state.rowId });
  };
  const copyRow = (state: RowMenuState): void => {
    setMenu(null);
    copyText(rowCopyText(cols, state.row));
  };

  const columnInfo = cols.map((col) => {
    const id = str(col["id"]) ?? "";
    const headChars = Array.from(spansText(col["head"])).length;
    let cellChars = 0;
    for (const row of rows) {
      const cells = object(row["cells"]) ?? {};
      cellChars = Math.max(cellChars, cellCharacterWidth(cells[id]));
    }
    const chars = Math.max(headChars, cellChars);
    return {
      id,
      natural: naturalWidth(chars),
      grow: columnGrow(col["grow"]),
      priority: columnPriority(col["priority"]),
      truncate: truncateOf(col["truncate"]),
    };
  });
  const checkWidth = checks ? CHECK_COLUMN_WIDTH : 0;
  const needs = columnInfo.map((col) => neededWidth(col.natural, col.grow, GROW_FLOOR_PX));
  const columnAvailable =
    available === null ? needs.reduce((sum, width) => sum + width, 0) : Math.max(0, available - checkWidth);
  const shown =
    available === null
      ? needs.map(() => true)
      : visibleColumns(
          needs,
          columnInfo.map((col) => col.priority),
          columnAvailable,
        );
  const visible = columnInfo.flatMap((info, index) => {
    const col = cols[index];
    if (col === undefined || shown[index] !== true) return [];
    return [{ index, col, info }];
  });
  const tracks =
    available === null
      ? visible.map((item) => item.info.natural)
      : trackWidths(
          visible.map((item) => item.info.natural),
          visible.map((item) => item.info.grow),
          columnAvailable,
          GROW_FLOOR_PX,
        );
  const visibleCols = visible.map((item, at) => {
    const width = tracks[at] ?? 0;
    return { index: item.index, col: item.col, info: item.info, width, maxChars: columnMaxChars(width) };
  });
  const tableWidth = checkWidth + tracks.reduce((sum, width) => sum + width, 0);

  const allPicked = enabledIds.length > 0 && enabledIds.every((id) => pickedSet.has(id));
  const hasHead = cols.some((col) => spansText(col["head"]) !== "");
  const menuNode =
    menu === null ? null : (
      <Popover
        anchor={{ x: menu.x, y: menu.y }}
        onClose={() => setMenu(null)}
        role="menu"
        onContextMenu={(event) => event.preventDefault()}
        className="min-w-28 rounded-md border border-border bg-card p-1 text-xs shadow-md"
      >
        {strings(menu.row["menu"]).map((act, index) => (
          <button
            key={index}
            type="button"
            role="menuitem"
            onClick={() => chooseMenu(menu, act)}
            className="block w-full rounded px-2 py-1 text-left hover:bg-muted"
          >
            {capitalized(act)}
          </button>
        ))}
        <button
          type="button"
          role="menuitem"
          onClick={() => copyRow(menu)}
          className="block w-full rounded px-2 py-1 text-left hover:bg-muted"
        >
          {COPY_ROW}
        </button>
      </Popover>
    );

  if (rows.length === 0) {
    return (
      <div ref={hostRef} className="min-w-0">
        <p className="text-center text-muted-foreground">
          <Spans value={p["empty"]} />
        </p>
        {menuNode}
      </div>
    );
  }

  return (
    <div ref={hostRef} className="min-w-0">
      {multi && picked.length > 0 ? (
        <div className="mb-1 flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-1 text-xs">
          <span>{picked.length} selected</span>
          <button type="button" onClick={() => change([])} className="text-primary">
            Clear
          </button>
          {records(p["bar"]).map((action, at) => (
            <CellButton
              key={at}
              button={{ ...action, text: action["text"] ?? action["title"] }}
              onAct={(act) => send({ ev: "action", act, value: picked })}
            />
          ))}
          <span className="text-muted-foreground">
            <Spans value={p["hint"]} />
          </span>
        </div>
      ) : null}
      <table role="table" className="min-w-0 table-fixed border-collapse text-[13px]" style={{ width: tableWidth }}>
        <colgroup>
          {checks ? <col style={{ width: checkWidth }} /> : null}
          {visibleCols.map((item) => (
            <col key={item.index} style={{ width: item.width }} />
          ))}
        </colgroup>
        {hasHead ? (
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {checks ? (
                <th className="w-8 px-3 py-1">
                  <Check
                    checked={allPicked}
                    mixed={!allPicked && picked.length > 0}
                    label="Select all"
                    onChange={() => change(allPicked ? [] : enabledIds)}
                  />
                </th>
              ) : null}
              {visibleCols.map(({ index, col, info, maxChars }) => {
                const id = info.id;
                const sorted = sort?.col === id;
                return (
                  <th
                    key={index}
                    aria-sort={sorted ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}
                    onClick={col["sortable"] === true ? () => sortBy(id) : undefined}
                    className={cn(
                      "px-3 py-1 text-left text-xs font-medium whitespace-nowrap",
                      info.truncate === "end" ? "truncate" : "overflow-hidden",
                      ALIGN[str(col["align"]) ?? ""],
                      col["sortable"] === true && "cursor-pointer",
                      sorted && "text-foreground",
                    )}
                  >
                    <CutSpans value={col["head"]} truncate={info.truncate} maxChars={maxChars} />
                    {sorted ? (sort.dir === "desc" ? " ↓" : " ↑") : null}
                  </th>
                );
              })}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row, at) => {
            const id = str(row["id"]) ?? String(at);
            const cells = object(row["cells"]) ?? {};
            const off = rowDisabled(row);
            const isPicked = pickedSet.has(id);
            const on = isPicked || p["selected"] === id;
            return (
              <tr
                key={id}
                aria-selected={on}
                aria-disabled={off || undefined}
                title={str(row["disabled"]) ?? str(row["title"])}
                onClick={!off && (selectable || multi) ? (event) => rowClick(id, event) : undefined}
                onDoubleClick={!off && selectable ? () => send({ ev: "activate", item: id }) : undefined}
                onContextMenu={!off ? (event) => openRowMenu(id, row, event) : undefined}
                className={cn(
                  "border-b border-border/60",
                  off && "opacity-50",
                  !off && (selectable || multi) && "cursor-pointer hover:bg-muted",
                  on && "bg-muted",
                )}
              >
                {checks ? (
                  <td className="w-8 px-3 py-1">
                    <Check
                      checked={isPicked}
                      disabled={off}
                      label={`Select ${id}`}
                      onChange={() => rowClick(id, { shiftKey: false } as MouseEvent)}
                    />
                  </td>
                ) : null}
                {visibleCols.map(({ index, col, info, maxChars }) => (
                  <td
                    key={index}
                    className={cn(
                      "px-3 py-1 whitespace-nowrap",
                      info.truncate === "end" ? "truncate" : "overflow-hidden",
                      ALIGN[str(col["align"]) ?? ""],
                      (col["mono"] === true || str(col["align"]) === "end") && "font-mono tabular-nums",
                    )}
                  >
                    <Cell
                      value={cells[info.id]}
                      onAct={(act) => !off && send({ ev: "action", act, item: id })}
                      truncate={info.truncate}
                      maxChars={maxChars}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {menuNode}
    </div>
  );
}
