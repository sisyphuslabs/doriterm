import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@doriface/ui";
import { JumpButton } from "../terminal/jump-button.tsx";
import type { DspNode } from "./document.ts";
import { BareRow } from "./bare-row.tsx";
import { TurnRowView, type TurnRow } from "./kinds.tsx";
import { rowGroups, transcriptRows, type RowGroup } from "./transcript-rows.ts";
import { useDrawnRows, type GroupLook } from "./use-drawn-rows.ts";

/** How near the end counts as at it. */
const END_PX = 24;

const NO_NODES: readonly DspNode[] = [];

const Row = memo(function Row({
  row,
  height,
}: {
  readonly row: TurnRow;
  /** Set while it is text only. */ readonly height: number | null;
}) {
  return (
    <div
      data-row-key={row.key}
      data-drawn={height === null ? "" : undefined}
      className={cn("flex flex-col px-4", height === null ? "pb-5" : "overflow-clip leading-relaxed")}
      style={height === null ? undefined : { height }}
    >
      {height === null ? <TurnRowView row={row} /> : <BareRow row={row} />}
    </div>
  );
});

/** The room above is for the first row's focus ring, which would be cut at the group's edge. */
const RING_PX = 4;

const Group = memo(function Group({ look: { group, heights, drawn, near } }: { readonly look: GroupLook }) {
  const bare = drawn === "";
  return (
    <div
      data-contained
      className={cn(
        "-mt-1 pt-1",
        bare ? "not-data-panel:[contain:strict]" : "not-data-panel:[contain:layout_paint_style]",
        bare && !near && "[content-visibility:auto]",
      )}
      style={bare ? { height: heights.reduce((sum, height) => sum + height, RING_PX) } : undefined}
    >
      {group.rows.map((row, at) => (
        <Row key={row.key} row={row} height={drawn[at] === "x" ? null : (heights[at] ?? 0)} />
      ))}
    </div>
  );
});

function useGroups(nodes: readonly DspNode[]): readonly RowGroup[] {
  const [was, setWas] = useState<{ readonly nodes: readonly DspNode[]; readonly groups: readonly RowGroup[] }>({
    nodes: NO_NODES,
    groups: [],
  });
  if (was.nodes === nodes) return was.groups;
  const groups = rowGroups(transcriptRows(nodes), was.groups);
  setWas({ nodes, groups });
  return groups;
}

const isAtEnd = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement): boolean =>
  scrollHeight - scrollTop - clientHeight < END_PX;

interface Stood {
  readonly top: number;
  readonly last: Element | null;
  readonly at: number;
}

/**
 * How far the person moved the view up from where it stood. The scroll position alone does not tell: the browser raises
 * it when something above grows. The last turn then stays where it is in the view, and a scroll moves it.
 */
const movedUp = (view: HTMLElement, stood: Stood | null): number =>
  stood?.last?.isConnected !== true || view.scrollTop === stood.top
    ? 0
    : stood.last.getBoundingClientRect().top - stood.at;

/**
 * The session's transcript. It follows new output until the person scrolls up or opens something at the end: a dock that
 * grows or a window that shrinks takes the end off the screen too, and must not stop it.
 */
export function Transcript({ main, refocus }: { readonly main: DspNode | undefined; readonly refocus: () => void }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const column = useRef<HTMLDivElement | null>(null);
  const following = useRef(true);
  /** Where the scroll position and the last turn stood while the end was followed. */
  const stood = useRef<Stood | null>(null);
  /** What a press opens grows downward from there; only the program's own output is followed. */
  const pressed = useRef(false);
  /** What the transcript held when the person left its end; null while it is followed. */
  const [leftAt, setLeftAt] = useState<{ readonly main: DspNode | undefined } | null>(null);

  const groups = useGroups(main?.c ?? NO_NODES);

  const note = useCallback((view: HTMLElement): void => {
    const last = column.current?.lastElementChild?.lastElementChild ?? null;
    stood.current = { top: view.scrollTop, last, at: last?.getBoundingClientRect().top ?? 0 };
  }, []);
  const follow = useCallback(
    (view: HTMLElement): void => {
      following.current = true;
      // Not when it is there already: in Firefox a write ends a turn of the wheel that has just begun.
      if (view.scrollHeight - view.scrollTop - view.clientHeight >= 1) view.scrollTop = view.scrollHeight;
      note(view);
      setLeftAt(null);
    },
    [note],
  );
  const leave = useCallback((): void => {
    if (following.current) setLeftAt({ main });
    following.current = false;
  }, [main]);
  /** `output`: the program's own, which is followed from anywhere near the end. */
  const settle = useCallback(
    (output: boolean): void => {
      const view = scroller.current;
      // In a hidden tab every size reads 0, which is no end to be at.
      if (view === null || view.clientHeight === 0 || !following.current) return;
      // This can run before the browser reports a scroll, and in the midst of one.
      const up = movedUp(view, stood.current);
      if (up <= (output ? END_PX : 1) && (isAtEnd(view) || !pressed.current)) follow(view);
      else if (!isAtEnd(view)) leave();
    },
    [follow, leave],
  );

  useLayoutEffect(() => {
    settle(true);
    pressed.current = false;
  }, [main, settle]);
  const newest = useRef(settle);
  useLayoutEffect(() => {
    newest.current = settle;
  }, [settle]);
  const settleNow = useCallback((): void => newest.current(false), []);
  const { shown, onScroll, keep, measuring, trial } = useDrawnRows(
    scroller,
    column,
    groups,
    following,
    follow,
    settleNow,
  );
  useEffect(() => {
    if (scroller.current === null || column.current === null) return undefined;
    const sizes = new ResizeObserver(() => settle(false));
    sizes.observe(scroller.current);
    sizes.observe(column.current);
    return () => sizes.disconnect();
  }, [settle]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
        onScroll={({ currentTarget: view }) => {
          if (view.clientHeight === 0) return;
          if (isAtEnd(view)) {
            // The first steps of a scroll away are near the end too: they are measured from where it began.
            if (!following.current || movedUp(view, stood.current) <= 1) note(view);
            following.current = true;
            setLeftAt(null);
          } else if (movedUp(view, stood.current) > 1) leave();
          onScroll(view);
        }}
        onClickCapture={({ target }) => {
          pressed.current = true;
          keep(target);
        }}
        onInputCapture={({ target }) => keep(target)}
        onFocusCapture={({ target }) => keep(target)}
      >
        <div ref={column} className="mx-auto w-full max-w-[880px] pt-6">
          {shown.map((look) => (
            <Group key={look.group.key} look={look} />
          ))}
        </div>
        {/* As wide as the column, out of sight and out of reach of find and select all. */}
        <div className="h-0 overflow-clip" aria-hidden inert>
          <div ref={trial} className="invisible mx-auto w-full max-w-[880px] [contain:layout_paint_style]">
            {measuring.map((row) => (
              <div key={row.key} className="flex flex-col px-4 pb-5">
                <TurnRowView row={row} />
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* The surface gives the terminal the keyboard on a mouse-up, which on a phone would raise the soft keyboard. */}
      <div className="contents" onMouseUp={(event) => event.stopPropagation()}>
        {leftAt === null ? null : (
          <JumpButton
            unread={leftAt.main !== main}
            className="right-4 bottom-2"
            onJump={() => {
              if (scroller.current !== null) follow(scroller.current);
            }}
            refocus={refocus}
          />
        )}
      </div>
    </div>
  );
}
