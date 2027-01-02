import type { ReactNode } from "react";
import { inline } from "./inline.tsx";

const TABLE_CELL_SPLIT = /(?<!\\)\|/;

export function tableRowCells(line: string): string[] {
  const trimmed = line.trim();
  const body = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutTrailing = body.endsWith("|") ? body.slice(0, -1) : body;
  return withoutTrailing.split(TABLE_CELL_SPLIT).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function tableColumnAlign(separatorCell: string): "left" | "right" | "center" | undefined {
  const left = separatorCell.startsWith(":");
  const right = separatorCell.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

export function isTableSeparatorRow(line: string): boolean {
  const cells = tableRowCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** GFM recognizes a table only when the delimiter row has exactly as many cells as the header row. */
export function isGfmTableHead(headerLine: string, separatorLine: string): boolean {
  return isTableSeparatorRow(separatorLine) && tableRowCells(headerLine).length === tableRowCells(separatorLine).length;
}

/** A GFM table: a header row, its `| --- |` alignment row, then any number of body rows. */
export function MdTable({ lines }: { readonly lines: readonly string[] }): ReactNode {
  const header = tableRowCells(lines[0] ?? "");
  const aligns = tableRowCells(lines[1] ?? "").map(tableColumnAlign);
  // GFM pads a short body row with empty cells and drops any extra cells beyond the header's own count.
  const rows = lines.slice(2).map((line) => {
    const cells = tableRowCells(line);
    return header.map((_, at) => cells[at] ?? "");
  });
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="min-w-0 border-collapse text-[13px]">
        <thead>
          <tr>
            {header.map((cell, at) => (
              <th
                key={at}
                className="border-b border-border px-3 py-1 text-left font-semibold"
                style={{ textAlign: aligns[at] }}
              >
                {inline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={r === rows.length - 1 ? undefined : "border-b border-border/60"}>
              {row.map((cell, at) => (
                <td key={at} className="px-3 py-1 align-top" style={{ textAlign: aligns[at] }}>
                  {inline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
