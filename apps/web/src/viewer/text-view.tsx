import { type UIEvent, useMemo, useState } from "react";

const LINE_PX = 20;
const OVERSCAN = 40;

export type LineWindow = { readonly first: number; readonly last: number };

export function visibleLines(scrollTop: number, height: number, total: number): LineWindow {
  const first = Math.max(0, Math.floor(scrollTop / LINE_PX) - OVERSCAN);
  const last = Math.min(total, Math.ceil((scrollTop + height) / LINE_PX) + OVERSCAN);
  return { first, last };
}

/** Text drawn only around what is on screen, so a file near the preview limit scrolls as fast as a short one. */
export function TextView({ data }: { readonly data: Uint8Array }) {
  const lines = useMemo(() => new TextDecoder().decode(data).split("\n"), [data]);
  const [view, setView] = useState({ top: 0, height: 800 });
  const { first, last } = visibleLines(view.top, view.height, lines.length);
  const onScroll = (event: UIEvent<HTMLDivElement>) =>
    setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
  return (
    <div
      data-slot="viewer-text"
      tabIndex={0}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-auto font-mono text-sm leading-5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <pre className="relative m-0 px-4" style={{ height: lines.length * LINE_PX + 32 }}>
        <code className="absolute inset-x-4 block" style={{ top: 16 + first * LINE_PX }}>
          {lines.slice(first, last).join("\n")}
        </code>
      </pre>
    </div>
  );
}
