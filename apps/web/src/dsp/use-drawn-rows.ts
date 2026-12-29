import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { canBeBare } from "./bare-row.tsx";
import { keptSelection } from "./kept-selection.ts";
import type { TurnRow } from "./kinds.tsx";
import { COLUMN_PX, guessedHeight, type RowGroup } from "./transcript-rows.ts";

/** How far from the screen rows are drawn, and how far they may be before they go back to text. */
const NEAR_PX = 700;
const FAR_PX = 2500;
/** How far their text is laid out: skipped until it is on the screen, the browser would show it one frame late. */
const AHEAD_PX = 9000;
/** A scroll this far in one frame passes rows by too quickly to be worth drawing. */
const FAST_PX = 1200;
const FAST_MS = 100;
/** Drawn, and let go, in one frame of a scroll, and in one go when it rests. */
const MOVING_ROWS = 6;
const RESTING_ROWS = 12;
const REST_MS = 120;
/**
 * To write the scroll position ends a turn of the wheel in WebKit, and a flick on a phone. So it is written after this
 * long without a scroll, or this near the top, where there is no other way.
 */
const CALM_MS = 150;
const TOP_PX = 3000;
/** Rows are measured this many at a time, for a part of the time between, so that a key or a click never waits for it. */
const MEASURED_ROWS = 4;
const SHARE = 4;
/** Heights are taken over this many at a time: each time can mean writing the scroll position. */
const TAKEN_ROWS = 120;
/** How a person begins a scroll, the scrollbar included: measuring stops there, before the scroll itself is reported. */
const TURNS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
const TOUCHES = ["touchstart", "touchend", "touchcancel"] as const;

interface Look {
  readonly drawn: ReadonlySet<string>;
  /** WebKit leaves text it has only just stopped laying out from what is selected: while something is, none is let go. */
  readonly selecting: boolean;
  /** The first and the last group whose text is laid out. */
  readonly near: readonly [number, number];
}

export interface GroupLook {
  readonly group: RowGroup;
  readonly heights: readonly number[];
  /** Which of its rows are drawn, one letter a row; empty when none is. */
  readonly drawn: string;
  readonly near: boolean;
}

interface Placed {
  readonly key: string;
  readonly group: number;
  readonly at: number;
  readonly top: number;
}

/** Every update makes the rows of the turn under way anew, most of them with the same nodes in them. */
function sameContent({ section: a, finished: one }: TurnRow, { section: b, finished: two }: TurnRow): boolean {
  if (one !== two) return false;
  if (a.kind === "message") return b.kind === "message" && a.node === b.node;
  return b.kind === "aside" && a.nodes.length === b.nodes.length && a.nodes.every((node, at) => node === b.nodes[at]);
}

const sum = (heights: readonly number[]): number => {
  let all = 0;
  for (const height of heights) all += height;
  return all;
};

/**
 * What is known of the rows' heights, and where that puts them. Asked several times a frame, so nothing here makes an
 * object for each row: a long transcript would have the browser clear them away in the midst of a scroll.
 */
class RowSizes {
  #groups: readonly RowGroup[] = [];
  #heights: (readonly number[])[] = [];
  #totals: number[] = [];
  readonly #measured = new Map<string, { readonly row: TurnRow; readonly height: number }>();
  #width = 0;

  set(groups: readonly RowGroup[], width: number): void {
    if (groups === this.#groups && width === this.#width) return;
    // Another width is another height for every row.
    if (width !== this.#width) this.#measured.clear();
    const [before, old] = [new Map(this.#groups.map((group, at) => [group, at])), this.#heights];
    this.#heights = groups.map((group) => {
      const at = width === this.#width ? before.get(group) : undefined;
      return (at === undefined ? undefined : old[at]) ?? group.rows.map((row) => this.#heightOf(row, width));
    });
    this.#totals = this.#heights.map(sum);
    this.#groups = groups;
    this.#width = width;
    this.#drawn = null;
  }

  #heightOf(row: TurnRow, width: number): number {
    const known = this.#measured.get(row.key);
    return known !== undefined && sameContent(known.row, row) ? known.height : guessedHeight(row, width);
  }

  of(group: number): readonly number[] {
    return this.#heights[group] ?? [];
  }

  isMeasured({ group, at }: Pick<Placed, "group" | "at">): boolean {
    const row = this.#groups[group]?.rows[at];
    return row !== undefined && this.#isMeasured(row);
  }

  #isMeasured(row: TurnRow): boolean {
    const known = this.#measured.get(row.key);
    return known !== undefined && sameContent(known.row, row);
  }

  /** Rows never measured as they are now: the nearest above this place first, then those below. */
  unmeasured(from: number, some: number, but: ReadonlyMap<string, unknown>): readonly TurnRow[] {
    const found: TurnRow[] = [];
    let start = 0;
    let top = 0;
    while (start < this.#groups.length - 1 && top + (this.#totals[start] ?? 0) < from)
      top += this.#totals[start++] ?? 0;
    const look = (row: TurnRow | undefined): void => {
      if (row !== undefined && !but.has(row.key) && !this.#isMeasured(row)) found.push(row);
    };
    for (let group = start; group >= 0 && found.length < some; group -= 1) {
      const rows = this.#groups[group]?.rows ?? [];
      for (let at = rows.length - 1; at >= 0 && found.length < some; at -= 1) look(rows[at]);
    }
    for (let group = start + 1; group < this.#groups.length && found.length < some; group += 1) {
      const rows = this.#groups[group]?.rows ?? [];
      for (let at = 0; at < rows.length && found.length < some; at += 1) look(rows[at]);
    }
    return found;
  }

  measure({ group, at }: Pick<Placed, "group" | "at">, height: number): void {
    const row = this.#groups[group]?.rows[at];
    if (row !== undefined) this.#measured.set(row.key, { row, height });
    const heights = this.#heights[group];
    if (heights === undefined || heights[at] === height) return;
    const next = heights.with(at, height);
    this.#heights[group] = next;
    this.#totals[group] = sum(next);
  }

  /** Takes these heights over, but for a row that says something else by now. */
  take(tried: ReadonlyMap<string, { readonly row: TurnRow; readonly height: number }>): void {
    for (let group = 0; group < this.#groups.length; group += 1) {
      const rows = this.#groups[group]?.rows ?? [];
      for (let at = 0; at < rows.length; at += 1) {
        const row = rows[at];
        const known = row === undefined ? undefined : tried.get(row.key);
        if (row === undefined || known === undefined || known.height === 0 || !sameContent(known.row, row)) continue;
        this.measure({ group, at }, known.height);
      }
    }
  }

  #drawn: {
    readonly keys: ReadonlySet<string>;
    readonly rows: readonly Pick<Placed, "key" | "group" | "at">[];
  } | null = null;

  /** The drawn rows: asked for several times with the same set, which never changes. */
  drawn(keys: ReadonlySet<string>): readonly Pick<Placed, "key" | "group" | "at">[] {
    if (this.#drawn?.keys === keys) return this.#drawn.rows;
    const found: Pick<Placed, "key" | "group" | "at">[] = [];
    for (let group = 0; group < this.#groups.length && found.length < keys.size; group += 1) {
      const rows = this.#groups[group]?.rows ?? [];
      for (let at = 0; at < rows.length; at += 1) {
        const key = rows[at]?.key;
        if (key !== undefined && keys.has(key)) found.push({ key, group, at });
      }
    }
    this.#drawn = { keys, rows: found };
    return found;
  }

  /** The rows between two places in the column. */
  between(from: number, to: number): readonly Placed[] {
    const found: Placed[] = [];
    let top = 0;
    for (let group = 0; group < this.#groups.length && top < to; group += 1) {
      const end = top + (this.#totals[group] ?? 0);
      if (end > from) {
        const [rows, heights] = [this.#groups[group]?.rows ?? [], this.of(group)];
        let y = top;
        for (let at = 0; at < rows.length; at += 1) {
          const [key, height] = [rows[at]?.key, heights[at] ?? 0];
          if (key !== undefined && y + height > from && y < to) found.push({ key, group, at, top: y });
          y += height;
        }
      }
      top = end;
    }
    return found;
  }

  /** The first and the last group between two places. */
  groupsBetween(from: number, to: number): readonly [number, number] {
    let [first, last] = [0, -1];
    let top = 0;
    for (let group = 0; group < this.#groups.length && top < to; group += 1) {
      const end = top + (this.#totals[group] ?? 0);
      if (end > from) {
        if (last < 0) first = group;
        last = group;
      }
      top = end;
    }
    return [first, last];
  }
}

/** What is read, and where on the screen it stands. */
interface Reading {
  readonly element: Element;
  readonly y: number;
  /** The scroll position it was seen at. */
  readonly scrolled: number;
}

/**
 * How far what was read has moved, but for the person's own scroll. When the page gets shorter near its end the browser
 * lowers the scroll position too, which is nobody's scroll; `atOnce`: read just now, so no person can have scrolled.
 */
function movedSince(view: HTMLElement, from: Reading, atOnce: boolean): number {
  const moved = from.element.getBoundingClientRect().top - from.y;
  const end = view.scrollHeight - view.clientHeight;
  const lowered = from.scrolled > end && view.scrollTop >= end - 1;
  return atOnce || lowered ? moved : moved + view.scrollTop - from.scrolled;
}

/** How wide the text can be: no wider than the column, however wide the window. In a hidden tab, that. */
const widthOf = (view: HTMLElement | null): number => Math.min(view?.clientWidth || COLUMN_PX, COLUMN_PX);

/**
 * Draws the rows near the screen and leaves the others as text. A row takes on its other form between two frames, the
 * nearest first and a few at a time; when a scroll is too fast for that, only its text is seen until it slows down. What
 * is read stays where it is, and so does what is selected.
 */
export function useDrawnRows(
  scroller: RefObject<HTMLElement | null>,
  column: RefObject<HTMLElement | null>,
  groups: readonly RowGroup[],
  following: RefObject<boolean>,
  toEnd: (view: HTMLElement) => void,
  /** Goes back to the end when it is followed, unless the person is on the way from it. */
  settle: () => void,
) {
  const [sizes] = useState(() => new RowSizes());
  const [look, setLook] = useState<Look>({ drawn: new Set(), near: [0, -1], selecting: false });
  const current = useRef(look);
  /** To be put back once the rows have changed. */
  const pending = useRef<{
    readonly reading: Reading | null;
    /** The end was on the screen, and is what stays in place. */
    readonly atEnd: boolean;
    readonly select: () => void;
  } | null>(null);
  const reading = useRef<Reading | null>(null);
  const width = useRef(COLUMN_PX);
  /** How much the rows above have grown without the scroll position saying so: taken from the space above the first row. */
  const owed = useRef(0);
  /** Groups whose text was ever laid out. */
  const laidOut = useRef(new Set<string>());
  /** The rows being measured, where they are, and the heights not taken over yet. */
  const [measuring, setTrying] = useState<readonly TurnRow[]>([]);
  const trial = useRef<HTMLDivElement | null>(null);
  const tried = useRef(new Map<string, { readonly row: TurnRow; readonly height: number }>());
  const kept = useRef(new Set<string>());
  const last = useRef({ top: 0, at: 0, fast: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const calm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** A finger is on the screen. */
  const touched = useRef(false);
  /** The drawn rows whose size is watched. */
  const watched = useRef(new Map<string, Element>());
  const due = useRef(false);

  const elementOf = useCallback(
    ({ group, at }: Pick<Placed, "group" | "at">): Element | undefined => column.current?.children[group]?.children[at],
    [column],
  );
  const read = useCallback((): Reading | null => {
    const [view, all] = [scroller.current, column.current];
    if (view === null || all === null) return null;
    const top = view.getBoundingClientRect().top;
    const from = top - all.getBoundingClientRect().top;
    // Where the first row should be; should it not be there, any that is seen will do.
    for (const place of sizes.between(from, from + view.clientHeight)) {
      const element = elementOf(place);
      const box = element?.getBoundingClientRect();
      if (element !== undefined && box !== undefined && box.bottom > top + 1)
        return { element, y: box.top, scrolled: view.scrollTop };
    }
    return null;
  }, [scroller, column, sizes, elementOf]);

  /** Pays what is owed with the scroll position, up to a part of a pixel. */
  const pay = useCallback((): void => {
    const [view, all] = [scroller.current, column.current];
    if (view === null || all === null) return;
    const whole = Math.round(owed.current);
    // Read first: near the end the page gets shorter with this, and the browser moves the position by itself.
    const before = view.scrollTop;
    all.style.marginTop = `${whole - owed.current}px`;
    if (whole !== 0) view.scrollTop = before + whole;
    const written = view.scrollTop - before;
    owed.current -= written;
    // Only this is known already: a scroll of the person's own can have come in between, and is still to be reported.
    last.current = { ...last.current, top: last.current.top + written };
    // At either end of the transcript there is nothing left to scroll by.
    if (Math.abs(owed.current) >= 1) owed.current = 0;
    all.style.marginTop = `${-owed.current}px`;
  }, [scroller, column]);
  /** Keeps what is read in its place when the rows above it have grown by this much. */
  const moveBy = useCallback(
    (moved: number): void => {
      const [view, all] = [scroller.current, column.current];
      if (view === null || all === null || Math.abs(moved) < 0.01) return;
      owed.current += moved;
      if (view.scrollTop > TOP_PX + owed.current) all.style.marginTop = `${-owed.current}px`;
      else pay();
    },
    [scroller, column, pay],
  );

  // By reference, so that nothing below changes with the output: the listeners on the page would be taken off and put on
  // again with it, and WebKit then goes through the whole page for where it has to answer the wheel or a finger.
  const newest = useRef(groups);
  useLayoutEffect(() => {
    newest.current = groups;
  }, [groups]);

  /** The next look: some more of the rows near the screen drawn, and at rest the far ones text again. */
  const next = useCallback(
    (some: number, when: "first" | "moving" | "resting"): Look | null => {
      const [view, all] = [scroller.current, column.current];
      if (view === null || all === null || view.clientHeight === 0) return null;
      const now = current.current;
      const resting = when === "resting";
      const top = view.getBoundingClientRect().top - all.getBoundingClientRect().top;
      const [middle, bottom] = [top + view.clientHeight / 2, top + view.clientHeight];
      const wanted = sizes
        .between(top - NEAR_PX, bottom + NEAR_PX)
        .filter((row) => !now.drawn.has(row.key))
        .toSorted((a, b) => Math.abs(a.top - middle) - Math.abs(b.top - middle));
      const add = wanted.slice(0, some).map(({ key }) => key);
      if (when === "first")
        for (const { rows } of newest.current)
          for (const row of rows) {
            if (canBeBare(row)) continue;
            kept.current.add(row.key);
            if (!now.drawn.has(row.key)) add.push(row.key);
          }
      const near = sizes.groupsBetween(top - AHEAD_PX, bottom + AHEAD_PX);
      // In a scroll too, a few at a time: one that goes on and on would leave more and more rows drawn behind it.
      const close =
        resting || some > 0 ? new Set(sizes.between(top - FAR_PX, bottom + FAR_PX).map(({ key }) => key)) : null;
      const allFar = close === null ? [] : [...now.drawn].filter((key) => !close.has(key) && !kept.current.has(key));
      const far = resting ? allFar : allFar.slice(0, MOVING_ROWS);
      const same = near[0] === now.near[0] && near[1] === now.near[1];
      if (add.length === 0 && far.length === 0 && same) return null;
      if (add.length === 0 && far.length === 0) return { ...now, near };
      const drawn = new Set(now.drawn);
      for (const key of add) drawn.add(key);
      for (const key of far) drawn.delete(key);
      return { ...now, drawn, near: same ? now.near : near };
    },
    [scroller, column, sizes],
  );
  const show = useCallback(
    (to: Look, from: Reading | null, end?: boolean): void => {
      const [was, view, all] = [current.current.drawn, scroller.current, column.current];
      const select = all === null ? () => undefined : keptSelection(all, (key) => was.has(key) !== to.drawn.has(key));
      const atEnd = end ?? (view !== null && view.scrollHeight - view.scrollTop - view.clientHeight < 1.5);
      pending.current = { reading: from, atEnd, select };
      current.current = to;
      setLook(to);
    },
    [scroller, column],
  );

  const drawnNow = look.drawn;
  const [first] = useState(groups);
  // Not read here: the page would be laid out for it with every change.
  sizes.set(groups, width.current);
  useLayoutEffect(() => {
    width.current = widthOf(scroller.current);
    sizes.set(first, width.current);
    // Only the first time; from then on a new width is told by the observer below.
  }, [scroller, sizes, first]);

  // The rows as they are now: their heights are read once, and what was read, or the end, goes back to its place.
  useLayoutEffect(() => {
    const view = scroller.current;
    if (view === null || view.clientHeight === 0) return;
    for (const place of sizes.drawn(look.drawn)) {
      if (sizes.isMeasured(place) && watched.current.has(place.key)) continue;
      const height = elementOf(place)?.getBoundingClientRect().height ?? 0;
      if (height > 0) sizes.measure(place, height);
    }
    const back = pending.current;
    pending.current = null;
    // Output can change a row above by itself: then what was read last counts.
    const from = back === null ? reading.current : back.reading;
    if (following.current && back?.atEnd === true) toEnd(view);
    else if (from?.element.isConnected === true) {
      moveBy(movedSince(view, from, back !== null));
    }
    if (following.current) settle();
    back?.select();
    reading.current = read();
  }, [look, groups, scroller, column, sizes, elementOf, following, toEnd, settle, read, moveBy]);

  // Before new output or a first look is painted, all that is near the screen is drawn.
  useLayoutEffect(() => {
    const step = next(Number.POSITIVE_INFINITY, "first");
    if (step !== null) show(step, read());
  }, [groups, next, show, read]);

  /** A drawn row can change by itself, as with a picture that arrives: one above the screen must not move what is read. */
  const catchUp = useCallback((): void => {
    const view = scroller.current;
    if (view === null || view.clientHeight === 0) return;
    let changed = false;
    for (const place of sizes.drawn(current.current.drawn)) {
      const height = elementOf(place)?.getBoundingClientRect().height ?? 0;
      if (height === 0 || Math.abs(height - (sizes.of(place.group)[place.at] ?? 0)) < 0.1) continue;
      sizes.measure(place, height);
      changed = true;
    }
    if (!changed) return;
    const from = reading.current;
    if (from?.element.isConnected === true) moveBy(movedSince(view, from, false));
    if (following.current) settle();
    reading.current = read();
  }, [scroller, sizes, elementOf, following, settle, read, moveBy]);

  /**
   * All around the screen is drawn: the other rows are measured beside the transcript, out of sight, so that no height
   * changes once a scroll reaches them. False when all are.
   */
  const measureSome = useCallback((): boolean => {
    const [view, all] = [scroller.current, column.current];
    if (view === null || all === null || view.clientHeight === 0) return false;
    const rows = sizes.unmeasured(
      view.getBoundingClientRect().top - all.getBoundingClientRect().top,
      MEASURED_ROWS,
      tried.current,
    );
    if (tried.current.size >= TAKEN_ROWS || (rows.length === 0 && tried.current.size > 0)) {
      // Before the new heights are known: after, the rows would be looked for where they are not yet.
      const from = read();
      sizes.take(tried.current);
      tried.current.clear();
      flushSync(() => show({ ...current.current }, from));
      reading.current = read();
    }
    if (rows.length === 0) return false;
    // Drawn, read and gone again in one step: nothing else ever sees these rows twice.
    flushSync(() => setTrying(rows));
    for (const [at, row] of rows.entries())
      tried.current.set(row.key, { row, height: trial.current?.children[at]?.getBoundingClientRect().height ?? 0 });
    flushSync(() => setTrying([]));
    return true;
  }, [scroller, column, sizes, show, read]);

  const rest = useCallback((): void => {
    clearTimeout(timer.current);
    const go = (): void => {
      last.current = { ...last.current, fast: false };
      catchUp();
      const step = next(RESTING_ROWS, "resting");
      if (step !== null) {
        const from = read();
        flushSync(() => show(step, from));
        reading.current = read();
        timer.current = setTimeout(go, 0);
        return;
      }
      const began = performance.now();
      if (measureSome()) timer.current = setTimeout(go, (performance.now() - began) * SHARE);
    };
    timer.current = setTimeout(go, REST_MS);
    clearTimeout(calm.current);
    calm.current = setTimeout(() => {
      if (Math.abs(owed.current) < 1 || touched.current) return;
      pay();
      reading.current = read();
    }, CALM_MS);
  }, [next, show, read, catchUp, measureSome, pay]);

  useEffect(() => {
    const [view, all] = [scroller.current, column.current];
    if (view === null || all === null) return undefined;
    const sized = new ResizeObserver(() => {
      if (widthOf(view) !== width.current) {
        width.current = widthOf(view);
        tried.current.clear();
        const from = reading.current;
        // Whether the end was on the screen cannot be read any more: the window has its new size.
        flushSync(() => show({ ...current.current }, from, following.current));
      }
      rest();
    });
    sized.observe(view);
    for (const turn of TURNS) document.addEventListener(turn, rest, { capture: true, passive: true });
    const onTouch = ({ touches }: TouchEvent): void => {
      touched.current = touches.length > 0;
      rest();
    };
    for (const touch of TOUCHES) document.addEventListener(touch, onTouch, { capture: true, passive: true });
    return () => {
      for (const touch of TOUCHES) document.removeEventListener(touch, onTouch, { capture: true });
      for (const turn of TURNS) document.removeEventListener(turn, rest, { capture: true });
      sized.disconnect();
      clearTimeout(timer.current);
      clearTimeout(calm.current);
    };
  }, [scroller, column, following, show, rest]);

  const watcher = useRef<ResizeObserver | null>(null);
  const seen = useRef(new WeakMap<Element, number>());
  useLayoutEffect(() => {
    const rows = watched.current;
    const changed = new ResizeObserver((entries) => {
      // Each row is reported once as it is first watched too, with the height that is known.
      let news = false;
      for (const { target, borderBoxSize } of entries) {
        const height = borderBoxSize[0]?.blockSize ?? 0;
        if (height === 0 || Math.abs(height - (seen.current.get(target) ?? 0)) < 0.1) continue;
        seen.current.set(target, height);
        news = true;
      }
      if (news) catchUp();
    });
    watcher.current = changed;
    for (const row of rows.values()) changed.observe(row);
    return () => {
      watcher.current = null;
      changed.disconnect();
    };
  }, [catchUp]);
  useLayoutEffect(() => {
    for (const [key, row] of watched.current) {
      if (drawnNow.has(key) && row.isConnected) continue;
      watcher.current?.unobserve(row);
      watched.current.delete(key);
    }
    for (const place of sizes.drawn(drawnNow)) {
      if (watched.current.has(place.key)) continue;
      const row = elementOf(place);
      if (row === undefined) continue;
      watched.current.set(place.key, row);
      seen.current.set(row, sizes.of(place.group)[place.at] ?? 0);
      watcher.current?.observe(row);
    }
  }, [drawnNow, groups, sizes, elementOf]);

  const onScroll = useCallback(
    (view: HTMLElement): void => {
      const [far, now] = [Math.abs(view.scrollTop - last.current.top), performance.now()];
      if (far < 1) return;
      if (Math.abs(owed.current) >= 1 && view.scrollTop < TOP_PX + owed.current) pay();
      // A single jump, as to a match of the browser's find, is drawn at once.
      const fast = far >= FAST_PX && now - last.current.at < FAST_MS;
      last.current = { top: view.scrollTop, at: now, fast };
      rest();
      if (due.current) return;
      due.current = true;
      // After the frame is out: before it, drawing would hold up the very scroll it is for.
      requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.addEventListener(
          "message",
          () => {
            port1.close();
            due.current = false;
            const step = next(last.current.fast ? 0 : MOVING_ROWS, "moving");
            if (step !== null) {
              const from = read();
              flushSync(() => show(step, from));
            }
            // Laid out here, in the time left, and not at the start of the next frame.
            reading.current = read();
          },
          { once: true },
        );
        port1.start();
        port2.postMessage(null);
      });
    },
    [next, show, read, rest, pay],
  );
  useEffect(() => {
    const mark = (): void => {
      const selection = window.getSelection();
      const all = column.current;
      const selecting =
        selection !== null && !selection.isCollapsed && all !== null && selection.containsNode(all, true);
      if (selecting === current.current.selecting) return;
      current.current = { ...current.current, selecting };
      setLook(current.current);
    };
    document.addEventListener("selectionchange", mark);
    return () => document.removeEventListener("selectionchange", mark);
  }, [column]);
  /** A row that was pressed or typed in stays drawn: its folds and drafts live in it. */
  const keep = useCallback((target: EventTarget): void => {
    const key =
      target instanceof Element ? target.closest<HTMLElement>("[data-row-key]")?.dataset["rowKey"] : undefined;
    if (key !== undefined) kept.current.add(key);
  }, []);

  const looks = useRef(new Map<string, GroupLook>());
  const shown = groups.map((group, at): GroupLook => {
    let drawn = "";
    if (group.rows.some((row) => look.drawn.has(row.key)))
      for (const row of group.rows) drawn += look.drawn.has(row.key) ? "x" : "-";
    const was = looks.current.get(group.key);
    // WebKit's select all begins at the first text that is laid out, and would leave out all before it.
    const edge = at === 0 || at === groups.length - 1;
    const near =
      edge || (at >= look.near[0] && at <= look.near[1]) || (look.selecting && laidOut.current.has(group.key));
    const heights = sizes.of(at);
    if (was?.group === group && was.drawn === drawn && was.near === near && was.heights === heights) return was;
    return { group, heights, drawn, near };
  });
  useLayoutEffect(() => {
    if (looks.current.size > shown.length * 2) looks.current.clear();
    for (const each of shown) if (looks.current.get(each.group.key) !== each) looks.current.set(each.group.key, each);
    for (const { near, group } of shown) if (near) laidOut.current.add(group.key);
  });
  return { shown, onScroll, keep, measuring, trial };
}
