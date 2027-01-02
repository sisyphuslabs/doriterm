import { type MouseEvent, type ReactNode, useRef, useState } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { type Json, str, strings } from "../props.ts";
import { records, Spans, spansText } from "../spans.tsx";
import { CellButton } from "./cell.tsx";
import { Check } from "./check.tsx";
import { enabledRowIds, pickAfterClick } from "./picking.ts";
import { RowMenu, type RowMenuState } from "./row-menu.tsx";
import { type Sort, sortOf, TableHead } from "./table-head.tsx";
import { TableRow } from "./table-row.tsx";
import { useTableColumns } from "./use-table-columns.ts";

const CHECK_COLUMN_WIDTH = 32;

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
  const checkWidth = checks ? CHECK_COLUMN_WIDTH : 0;
  const { hostRef, shown, tableWidth } = useTableColumns(cols, rows, checkWidth);

  const send = (event: Json): void => surface?.send({ id: node.id, ...event });
  const change = (next: readonly string[]): void => {
    askPicks(next);
    send({ ev: "change", value: next });
  };
  const rowClick = (row: string, event: Pick<MouseEvent, "shiftKey">): void => {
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

  const allPicked = enabledIds.length > 0 && enabledIds.every((id) => pickedSet.has(id));
  const hasHead = cols.some((col) => spansText(col["head"]) !== "");
  const menuNode =
    menu === null ? null : (
      <RowMenu
        menu={menu}
        cols={cols}
        onAct={(act, rowId) => send({ ev: "action", act, item: rowId })}
        onClose={() => setMenu(null)}
      />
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
          {shown.map((column) => (
            <col key={column.index} style={{ width: column.width }} />
          ))}
        </colgroup>
        {hasHead ? (
          <TableHead
            shown={shown}
            sort={sort}
            onSort={sortBy}
            check={
              checks ? (
                <Check
                  checked={allPicked}
                  mixed={!allPicked && picked.length > 0}
                  label="Select all"
                  onChange={() => change(allPicked ? [] : enabledIds)}
                />
              ) : null
            }
          />
        ) : null}
        <tbody>
          {rows.map((row, at) => {
            const id = str(row["id"]) ?? String(at);
            return (
              <TableRow
                key={id}
                id={id}
                row={row}
                shown={shown}
                checks={checks}
                picked={pickedSet.has(id)}
                selected={p["selected"] === id}
                clickable={selectable || multi}
                onClick={(event) => rowClick(id, event)}
                onActivate={selectable ? () => send({ ev: "activate", item: id }) : undefined}
                onMenu={(event) => openRowMenu(id, row, event)}
                onAct={(act) => send({ ev: "action", act, item: id })}
              />
            );
          })}
        </tbody>
      </table>
      {menuNode}
    </div>
  );
}
