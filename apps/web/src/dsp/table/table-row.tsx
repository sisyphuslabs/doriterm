import { cn } from "@doriface/ui";
import type { MouseEvent, ReactNode } from "react";
import { type Json, object, str } from "../props.ts";
import { ALIGN } from "./align.ts";
import { Cell } from "./cell.tsx";
import { Check } from "./check.tsx";
import { rowDisabled } from "./picking.ts";
import type { ShownColumn } from "./use-table-columns.ts";

export function TableRow({
  id,
  row,
  shown,
  checks,
  picked,
  selected,
  clickable,
  onClick,
  onActivate,
  onMenu,
  onAct,
}: {
  readonly id: string;
  readonly row: Json;
  readonly shown: readonly ShownColumn[];
  /** Whether the row starts with a box to pick it. */
  readonly checks: boolean;
  readonly picked: boolean;
  readonly selected: boolean;
  readonly clickable: boolean;
  readonly onClick: (event: Pick<MouseEvent, "shiftKey">) => void;
  readonly onActivate: (() => void) | undefined;
  readonly onMenu: (event: MouseEvent) => void;
  readonly onAct: (act: string) => void;
}): ReactNode {
  const cells = object(row["cells"]) ?? {};
  const off = rowDisabled(row);
  const on = picked || selected;
  return (
    <tr
      aria-selected={on}
      aria-disabled={off || undefined}
      title={str(row["disabled"]) ?? str(row["title"])}
      onClick={!off && clickable ? onClick : undefined}
      onDoubleClick={off ? undefined : onActivate}
      onContextMenu={off ? undefined : onMenu}
      className={cn(
        "border-b border-border/60",
        off && "opacity-50",
        !off && clickable && "cursor-pointer hover:bg-muted",
        on && "bg-muted",
      )}
    >
      {checks ? (
        <td className="w-8 px-3 py-1">
          <Check checked={picked} disabled={off} label={`Select ${id}`} onChange={() => onClick({ shiftKey: false })} />
        </td>
      ) : null}
      {shown.map(({ index, col, id: column, truncate, maxChars }) => (
        <td
          key={index}
          className={cn(
            "px-3 py-1 whitespace-nowrap",
            truncate === "end" ? "truncate" : "overflow-hidden",
            ALIGN[str(col["align"]) ?? ""],
            (col["mono"] === true || str(col["align"]) === "end") && "font-mono tabular-nums",
          )}
        >
          <Cell value={cells[column]} onAct={(act) => !off && onAct(act)} truncate={truncate} maxChars={maxChars} />
        </td>
      ))}
    </tr>
  );
}
