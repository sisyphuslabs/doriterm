import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { AnsiText } from "../kinds-data.tsx";
import { strings } from "../props.ts";
import { rowsCols, capRowLines } from "./row-lines.ts";

export function Rows({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const lines = strings(p["lines"]);
  const shown = capRowLines(lines);
  const cols = rowsCols(p["cols"]);
  const rowsLabel = `Fallback rows (${lines.length})`;
  return (
    <div
      data-id={node.id}
      className="sf sf-rows relative min-w-0 overflow-hidden font-mono text-[12.5px] leading-[1.35] text-term-fg"
    >
      <span
        title={rowsLabel}
        aria-label={rowsLabel}
        className="sf-rows-mark absolute right-0 top-0 z-[1] h-4 rounded bg-muted px-1.5 text-[10px] font-medium leading-4 tracking-[0.02em] text-dim"
      >
        fallback
      </span>
      <div className="sf-term-clip relative min-w-0 overflow-x-auto">
        <div className="tv-mini" style={{ width: `${cols}ch`, tabSize: 8 }}>
          {shown.map((line, index) => (
            <div key={index} className="min-h-[1.35em] whitespace-pre leading-[1.35]">
              <AnsiText text={line} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
