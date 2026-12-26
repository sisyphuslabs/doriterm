import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { JumpButton } from "../terminal/jump-button.tsx";
import type { DspNode } from "./document.ts";
import { TurnRowView, type TurnRow } from "./kinds.tsx";
import { drawnRows, transcriptRows } from "./transcript-rows.ts";

/** How near the end counts as at it. */
const END_PX = 8;
const OVERSCAN = 6;
/** The space between rows, as `gap-5` sets it inside a turn, and around the transcript. */
const GAP = 20;
const PAD_TOP = 24;
const PAD_BOTTOM = 20;
/** A row's height until it is first drawn and measured: a folded run of tool calls is one line, a message a few. */
const FOLDED_PX = 28;
const MESSAGE_PX = 96;

const NO_NODES: readonly DspNode[] = [];

const estimate = ({ section, finished }: TurnRow): number =>
  section.kind === "aside" && finished ? FOLDED_PX : MESSAGE_PX;

/** Read from the element: the virtualizer's own offset is still the old one while a scroll is being handled. */
const atEnd = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement): boolean =>
  scrollHeight - scrollTop - clientHeight <= END_PX;

function rowKeyAt(scroller: HTMLElement, node: Node | null): string | undefined {
  const element = node instanceof Element ? node : node?.parentElement;
  const row = element?.closest<HTMLElement>("[data-row-key]");
  return row !== null && row !== undefined && scroller.contains(row) ? row.dataset["rowKey"] : undefined;
}

/** The first and last row of the text selected in the scroller: the rows between must stay drawn to be copied. */
function useSelectedRows(scroller: { readonly current: HTMLElement | null }): readonly [string, string] | null {
  const [selected, setSelected] = useState<readonly [string, string] | null>(null);
  useEffect(() => {
    const read = (): void => {
      const selection = window.getSelection();
      const within = scroller.current;
      const open = selection !== null && !selection.isCollapsed && within !== null;
      const from = open ? rowKeyAt(within, selection.anchorNode) : undefined;
      const to = open ? rowKeyAt(within, selection.focusNode) : undefined;
      setSelected((now) => {
        if (from === undefined || to === undefined) return null;
        return now?.[0] === from && now[1] === to ? now : [from, to];
      });
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [scroller]);
  return selected;
}

/**
 * The session's transcript. Only the rows near the screen are drawn, plus those the user acted in, whose folds and
 * drafts live in the drawn row. It follows new output until the user scrolls up or opens something at the end: a dock
 * that grows or a window that shrinks takes the end off the screen too, and must not stop it.
 */
export function Transcript({ main, refocus }: { readonly main: DspNode | undefined; readonly refocus: () => void }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const rows = useMemo(() => transcriptRows(main?.c ?? NO_NODES), [main]);
  const selected = useSelectedRows(scroller);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  // What the user opens at the end grows downward from where they pressed; only the program's own output is followed.
  const [acted, setActed] = useState<{ readonly main: DspNode | undefined; readonly size: number } | null>(null);
  const opening = acted !== null && acted.main === main;
  /** What the transcript held when the user left its end; null while it is followed. */
  const [leftAt, setLeftAt] = useState<{ readonly main: DspNode | undefined } | null>(null);
  const lastTop = useRef(0);

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: useCallback((index: number) => rows[index]?.key ?? index, [rows]),
    estimateSize: (index) => {
      const row = rows[index];
      return row === undefined ? MESSAGE_PX : estimate(row);
    },
    rangeExtractor: useCallback(
      (range: Range) => drawnRows(defaultRangeExtractor(range), rows, touched, selected),
      [rows, touched, selected],
    ),
    overscan: OVERSCAN,
    gap: GAP,
    paddingStart: PAD_TOP,
    paddingEnd: PAD_BOTTOM,
    anchorTo: opening ? "start" : "end",
    followOnAppend: true,
    scrollEndThreshold: END_PX,
  });

  useLayoutEffect(() => virtualizer.scrollToEnd(), [virtualizer]);
  useLayoutEffect(() => {
    // In a hidden tab every size reads 0, which is no end to be at.
    const view = scroller.current;
    if (view === null || view.clientHeight === 0) return;
    // The browser scrolls to what takes the focus, and this can run before it reports that scroll.
    const up = view.scrollTop < lastTop.current;
    if (atEnd(view)) setLeftAt(null);
    else if (leftAt === null) {
      if (up || (opening && virtualizer.getTotalSize() > acted.size)) setLeftAt({ main });
      else virtualizer.scrollToEnd();
    }
    lastTop.current = view.scrollTop;
  });

  const keep = (target: EventTarget): boolean => {
    const key = scroller.current === null ? undefined : rowKeyAt(scroller.current, target as Node);
    if (key === undefined) return false;
    setTouched((now) => (now.has(key) ? now : new Set(now).add(key)));
    return true;
  };
  const act = (target: EventTarget): void => {
    if (keep(target)) setActed({ main, size: virtualizer.getTotalSize() });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
        onScroll={({ currentTarget }) => {
          const up = currentTarget.scrollTop < lastTop.current;
          lastTop.current = currentTarget.scrollTop;
          // At once: the virtualizer draws within this same event, and would pull a still followed transcript back.
          if (up && leftAt === null && currentTarget.clientHeight > 0 && !atEnd(currentTarget))
            flushSync(() => setLeftAt({ main }));
        }}
        onFocusCapture={(event) => keep(event.target)}
        onClickCapture={(event) => act(event.target)}
        onInputCapture={(event) => act(event.target)}
      >
        <div className="relative mx-auto w-full max-w-[880px]" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            return row === undefined ? null : (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                data-row-key={row.key}
                className="absolute inset-x-0 flex flex-col px-4"
                style={{ top: item.start }}
              >
                <TurnRowView row={row} />
              </div>
            );
          })}
        </div>
      </div>
      {leftAt === null ? null : (
        // The surface gives the terminal the keyboard on a mouse-up, which on a phone would raise the soft keyboard.
        <div className="contents" onMouseUp={(event) => event.stopPropagation()}>
          <JumpButton
            unread={leftAt.main !== main}
            className="right-4 bottom-2"
            onJump={() => virtualizer.scrollToEnd()}
            refocus={refocus}
          />
        </div>
      )}
    </div>
  );
}
