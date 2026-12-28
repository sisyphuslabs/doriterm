import { cn } from "@doriface/ui";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { useSurface } from "./interaction.tsx";
import { num, str } from "./props.ts";
import { slashIndex } from "./slash-highlight.ts";
import { records } from "./spans.tsx";

const DEFAULT_ROW_HEIGHT = 28;
const ROW_GAP = 2;
const LIST_PAD = 4;
const VIEWPORT_MAX_PX = 240;
const OVERSCAN = 4;

/**
 * The composer's own slash-command autocomplete: open while the first token being typed is `/` plus a run of
 * non-space characters that matches at least one of omo's own commands, right above the composer in normal
 * document flow (the dock is pinned to the bottom of the viewport, so a dropdown below it would run off-screen).
 * Virtualizes the scrollable list using measured row height so hundreds of commands render only the visible
 * window plus overscan (and the highlighted row) while keeping arrow-key, wheel, and touch scrolling smooth.
 */
export function SlashMenu({ node: { id, p } }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const items = records(p["items"]);
  const answer = { index: num(p["index"]) ?? 0, mark: num(p["mark"]), moves: num(p["moves"]) ?? 0 };
  const keys = surface?.slashKeys;
  const index = keys === undefined ? answer.index : slashIndex(answer, keys, items.length);
  const activeIndex = items.length === 0 ? -1 : Math.min(Math.max(index, 0), items.length - 1);
  const stride = rowHeight + ROW_GAP;
  const totalHeight = items.length === 0 ? 0 : LIST_PAD * 2 + items.length * stride - ROW_GAP;

  useLayoutEffect(() => {
    const first = listRef.current?.querySelector<HTMLElement>('[role="option"]');
    if (first === null || first === undefined) return;
    const measured = Math.round(first.getBoundingClientRect().height);
    if (measured > 0 && measured !== rowHeight) setRowHeight(measured);
  }, [items.length, rowHeight]);

  const prevActiveRef = useRef(activeIndex);
  const itemsSignature = items.map((item) => str(item["name"]) ?? "").join("\0");
  const prevItemsRef = useRef(itemsSignature);
  useEffect(() => {
    const list = listRef.current;
    if (list === null || activeIndex < 0) return;
    const viewHeight = list.clientHeight > 0 ? list.clientHeight : VIEWPORT_MAX_PX;
    const maxScroll = Math.max(0, totalHeight - viewHeight);
    let nextScroll = Math.min(list.scrollTop, maxScroll);
    const activeChanged = prevActiveRef.current !== activeIndex;
    const itemsChanged = prevItemsRef.current !== itemsSignature;
    prevActiveRef.current = activeIndex;
    prevItemsRef.current = itemsSignature;
    if (activeChanged || itemsChanged) {
      const itemTop = LIST_PAD + activeIndex * stride;
      const itemBottom = itemTop + rowHeight + LIST_PAD;
      if (itemTop - LIST_PAD < nextScroll) nextScroll = itemTop - LIST_PAD;
      else if (itemBottom > nextScroll + viewHeight) nextScroll = itemBottom - viewHeight;
    }
    if (nextScroll !== list.scrollTop) {
      list.scrollTop = nextScroll;
      setScrollTop(nextScroll);
    }
  }, [activeIndex, itemsSignature, rowHeight, stride, totalHeight]);

  if (items.length === 0) return null;

  const clampedScroll = Math.max(0, Math.min(scrollTop, Math.max(0, totalHeight - VIEWPORT_MAX_PX)));
  const start = Math.max(0, Math.floor((clampedScroll - LIST_PAD) / stride) - OVERSCAN);
  const end = Math.min(items.length, Math.ceil((clampedScroll + VIEWPORT_MAX_PX) / stride) + OVERSCAN);
  const renderedIndices: number[] = [];
  if (activeIndex >= 0 && activeIndex < start) renderedIndices.push(activeIndex);
  for (let i = start; i < end; i += 1) renderedIndices.push(i);
  if (activeIndex >= end && activeIndex < items.length) renderedIndices.push(activeIndex);

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Slash commands"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      className="sf-slash-menu mb-1 min-w-0 max-h-60 overflow-y-auto overscroll-contain touch-pan-y rounded-md border border-border bg-popover text-xs text-popover-foreground shadow-md"
    >
      <div className="relative w-full" style={{ height: `${totalHeight}px` }}>
        {renderedIndices.map((itemIndex) => {
          const item = items[itemIndex];
          if (item === undefined) return null;
          const name = str(item["name"]) ?? "";
          const description = str(item["description"]);
          return (
            <div
              key={`${name}-${itemIndex}`}
              role="option"
              aria-selected={itemIndex === activeIndex}
              aria-setsize={items.length}
              aria-posinset={itemIndex + 1}
              // On a phone a tap would take the focus from the terminal: the keyboard closes, the rows move, the tap misses.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (surface !== null) surface.send({ ev: "pick", id, index: itemIndex });
              }}
              style={{ top: `${LIST_PAD + itemIndex * stride}px` }}
              className={cn(
                "absolute right-1 left-1 flex min-h-7 min-w-0 items-center gap-2 rounded px-2 py-1 coarse:min-h-11",
                itemIndex === activeIndex ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60",
              )}
            >
              <span className="shrink-0 font-medium text-foreground">/{name}</span>
              {description === undefined || description === "" ? null : (
                <span className="min-w-0 truncate">{description}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
