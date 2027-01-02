import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { object, str } from "../props.ts";
import { ALIGN } from "./align.ts";
import { CutSpans } from "./cell.tsx";
import type { ShownColumn } from "./use-table-columns.ts";

export interface Sort {
  readonly col: string;
  readonly dir: "asc" | "desc";
}

export function sortOf(value: unknown): Sort | undefined {
  const json = object(value);
  const col = str(json?.["col"]);
  return col === undefined ? undefined : { col, dir: json?.["dir"] === "desc" ? "desc" : "asc" };
}

export function TableHead({
  shown,
  sort,
  onSort,
  check,
}: {
  readonly shown: readonly ShownColumn[];
  readonly sort: Sort | undefined;
  readonly onSort: (col: string) => void;
  /** The box that picks every row, where rows have one. */
  readonly check: ReactNode;
}): ReactNode {
  return (
    <thead>
      <tr className="border-b border-border text-muted-foreground">
        {check === null ? null : <th className="w-8 px-3 py-1">{check}</th>}
        {shown.map(({ index, col, id, truncate, maxChars }) => {
          const sorted = sort?.col === id;
          return (
            <th
              key={index}
              aria-sort={sorted ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}
              onClick={col["sortable"] === true ? () => onSort(id) : undefined}
              className={cn(
                "px-3 py-1 text-left text-xs font-medium whitespace-nowrap",
                truncate === "end" ? "truncate" : "overflow-hidden",
                ALIGN[str(col["align"]) ?? ""],
                col["sortable"] === true && "cursor-pointer",
                sorted && "text-foreground",
              )}
            >
              <CutSpans value={col["head"]} truncate={truncate} maxChars={maxChars} />
              {sorted ? (sort.dir === "desc" ? " ↓" : " ↑") : null}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}
