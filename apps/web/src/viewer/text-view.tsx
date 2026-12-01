import { type UIEvent, useMemo, useState } from "react";

const LINE_PX = 20;
const OVERSCAN = 40;
const PAD_TOP = 16;

export type LineWindow = { readonly first: number; readonly last: number };

export function visibleLines(scrollTop: number, height: number, total: number): LineWindow {
  const first = Math.max(0, Math.floor(scrollTop / LINE_PX) - OVERSCAN);
  const last = Math.min(total, Math.ceil((scrollTop + height) / LINE_PX) + OVERSCAN);
  return { first, last };
}

/** The gutter's width in characters: the widest line number, never under two (mockup 01). */
export const gutterChars = (total: number): number => Math.max(2, String(total).length);

/**
 * Text drawn only around what is on screen, so a file near the preview limit scrolls as fast as a short one, with
 * line numbers in a gutter drawn from the same window; the numbers are not part of the text a selection copies.
 */
export function TextView({ data }: { readonly data: Uint8Array }) {
  const lines = useMemo(() => new TextDecoder().decode(data).split("\n"), [data]);
  const [view, setView] = useState({ top: 0, height: 800 });
  const { first, last } = visibleLines(view.top, view.height, lines.length);
  const onScroll = (event: UIEvent<HTMLDivElement>) =>
    setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
  const numbers = Array.from({ length: last - first }, (_, at) => first + at + 1).join("\n");
  return (
    <div
      data-slot="viewer-text"
      tabIndex={0}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-auto font-mono text-sm leading-5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <div className="relative flex" style={{ height: lines.length * LINE_PX + PAD_TOP * 2 }}>
        <pre
          data-slot="viewer-gutter"
          aria-hidden
          className="sticky left-0 m-0 shrink-0 bg-card pr-4 pl-3 text-right text-muted-foreground tabular-nums select-none"
          style={{ width: `calc(${gutterChars(lines.length)}ch + 1.75rem)` }}
        >
          <span className="absolute inset-x-0 block pr-4" style={{ top: PAD_TOP + first * LINE_PX }}>
            {numbers}
          </span>
        </pre>
        <pre className="relative m-0 min-w-0 flex-1 pr-4">
          <code className="absolute left-0 block" style={{ top: PAD_TOP + first * LINE_PX }}>
            {lines.slice(first, last).join("\n")}
          </code>
        </pre>
      </div>
    </div>
  );
}
