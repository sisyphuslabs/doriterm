import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { type Json, object, str } from "../props.ts";
import { spansText } from "../spans.tsx";
import { cellCharacterWidth } from "./text.ts";
import {
  columnGrow,
  columnMaxChars,
  columnPriority,
  GROW_FLOOR_CHARS,
  naturalWidth,
  neededWidth,
  trackWidths,
  visibleColumns,
} from "./widths.ts";
import { truncateOf, type Truncate } from "./truncate.ts";

const GROW_FLOOR_PX = naturalWidth(GROW_FLOOR_CHARS);

/** A column that is shown, at the width it got. */
export interface ShownColumn {
  /** Its place among all the program's columns. */
  readonly index: number;
  readonly col: Json;
  readonly id: string;
  readonly truncate: Truncate;
  readonly width: number;
  readonly maxChars: number;
}

/** The width of the element at `hostRef`, null until it is known. */
function useWidth(): { readonly hostRef: RefObject<HTMLDivElement | null>; readonly available: number | null } {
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
  return { hostRef, available };
}

/** Which columns fit beside `besideWidth`, and how wide each is: by what it holds, what it may grow and its priority. */
export function useTableColumns(
  cols: readonly Json[],
  rows: readonly Json[],
  besideWidth: number,
): {
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly shown: readonly ShownColumn[];
  readonly tableWidth: number;
} {
  const { hostRef, available } = useWidth();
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
  const needs = columnInfo.map((col) => neededWidth(col.natural, col.grow, GROW_FLOOR_PX));
  const columnAvailable =
    available === null ? needs.reduce((sum, width) => sum + width, 0) : Math.max(0, available - besideWidth);
  const fits =
    available === null
      ? needs.map(() => true)
      : visibleColumns(
          needs,
          columnInfo.map((col) => col.priority),
          columnAvailable,
        );
  const visible = columnInfo.flatMap((info, index) => {
    const col = cols[index];
    if (col === undefined || fits[index] !== true) return [];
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
  const shown = visible.map(({ index, col, info }, at): ShownColumn => {
    const width = tracks[at] ?? 0;
    return { index, col, id: info.id, truncate: info.truncate, width, maxChars: columnMaxChars(width) };
  });
  return { hostRef, shown, tableWidth: besideWidth + tracks.reduce((sum, width) => sum + width, 0) };
}
