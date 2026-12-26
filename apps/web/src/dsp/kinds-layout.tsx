import { cn } from "@doriface/ui";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type UIEvent,
} from "react";
import type { DspNode, DspProps } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { Spans, spansText } from "./spans.tsx";
import { num, object, str } from "./props.ts";

type SplitDir = "row" | "col";
type SplitVariant = "hairline" | "gutter" | "tiles";
type ScrollVariant = "bar" | "fade";
type EmptyVariant = "center" | "inline" | "drop";

export function extentCss(value: unknown): string | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? `${value * 100}%` : undefined;
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value);
  if (match === null) return undefined;
  const amount = match[1];
  return match[2] === "ch" ? `calc(${amount} * var(--sf-cw, 8px))` : `calc(${amount} * var(--sf-lh, 17px))`;
}

export function normalizeSizes(sizes: unknown, count: number): number[] {
  if (count <= 0) return [];
  const raw: readonly unknown[] = Array.isArray(sizes) ? sizes : [];
  const known = Array.from({ length: count }, (_, index) => {
    const value = raw[index];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
  });
  let sum = 0;
  let valid = 0;
  for (const value of known) {
    if (value === undefined) continue;
    sum += value;
    valid += 1;
  }
  const fill = valid === 0 ? 1 : valid === count ? 0 : 1 - sum > 0 ? (1 - sum) / (count - valid) : sum / valid;
  const values = known.map((value) => value ?? fill);
  const total = values.reduce((acc, value) => acc + value, 0);
  return values.map((value) => value / total);
}

export function roundShares(shares: readonly number[]): number[] {
  const rounded = shares.map((share) => Math.round(share * 10000) / 10000);
  const total = rounded.reduce((sum, share) => sum + share, 0);
  const diff = Math.round((1 - total) * 10000) / 10000;
  if (rounded.length === 0 || diff === 0) return rounded;
  return [...rounded.slice(0, -1), Math.round(((rounded.at(-1) ?? 0) + diff) * 10000) / 10000];
}

export function clampShares(shares: readonly number[], mins: readonly number[]): number[] {
  const count = shares.length;
  if (count === 0) return [];
  const floor = shares.map((_, index) => Math.min(Math.max(mins[index] ?? 0, 0), 1));
  const floorSum = floor.reduce((sum, value) => sum + value, 0);
  if (floorSum >= 1) return floor.map((value) => (floorSum === 0 ? 1 / count : value / floorSum));
  const fixed = shares.map(() => false);
  for (let pass = 0; pass < count; pass += 1) {
    let fixedSum = 0;
    let freeSum = 0;
    let freeCount = 0;
    for (let index = 0; index < count; index += 1) {
      if (fixed[index] === true) fixedSum += floor[index] ?? 0;
      else {
        freeSum += shares[index] ?? 0;
        freeCount += 1;
      }
    }
    const room = 1 - fixedSum;
    let changed = false;
    for (let index = 0; index < count; index += 1) {
      if (fixed[index] === true) continue;
      const target = freeSum > 0 ? (room * (shares[index] ?? 0)) / freeSum : room / freeCount;
      if (target < (floor[index] ?? 0)) {
        fixed[index] = true;
        changed = true;
      }
    }
    if (!changed) break;
  }
  let fixedSum = 0;
  let freeSum = 0;
  let freeCount = 0;
  for (let index = 0; index < count; index += 1) {
    if (fixed[index] === true) fixedSum += floor[index] ?? 0;
    else {
      freeSum += shares[index] ?? 0;
      freeCount += 1;
    }
  }
  if (freeCount === 0) {
    return floor.map((value, index) => (index === count - 1 ? value + (1 - fixedSum) : value));
  }
  const room = 1 - fixedSum;
  return shares.map((share, index) => {
    if (fixed[index] === true) return floor[index] ?? 0;
    return freeSum > 0 ? (room * share) / freeSum : room / freeCount;
  });
}

export function dragShares(origin: readonly number[], at: number, delta: number, mins: readonly number[]): number[] {
  const next = [...origin];
  const first = origin[at];
  const second = origin[at + 1];
  if (first === undefined || second === undefined) return next;
  const total = first + second;
  const low = Math.min(Math.max(mins[at] ?? 0, 0), total);
  const high = Math.max(total - Math.min(Math.max(mins[at + 1] ?? 0, 0), total), low);
  const value = Math.min(Math.max(first + delta, low), high);
  next[at] = value;
  next[at + 1] = total - value;
  return next;
}

export function paneMinFractions(
  min: unknown,
  count: number,
  span: number,
  cellWidth: number,
  lineHeight: number,
): number[] {
  return Array.from({ length: count }, (_, index) => {
    const value = Array.isArray(min) ? min[index] : min;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.min(value, 1) : 0;
    if (typeof value !== "string" || span <= 0) return 0;
    const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value);
    if (match === null) return 0;
    const amount = Number(match[1]);
    const px = match[2] === "ch" ? amount * cellWidth : amount * lineHeight;
    return Math.min(Math.max(px / span, 0), 1);
  });
}

export interface Noun {
  readonly one: string;
  readonly many: string;
}

export function nounOf(value: unknown): Noun | undefined {
  if (typeof value === "string" && value !== "") return { one: value, many: `${value}s` };
  if (!Array.isArray(value)) return undefined;
  const words = value.filter((word): word is string => typeof word === "string" && word !== "");
  const one = words[0];
  if (one === undefined) return undefined;
  return { one, many: words[1] ?? `${one}s` };
}

export function nounLabel(count: number, kind: "more" | "new", noun: Noun | undefined): string {
  const base = `${count} ${kind}`;
  if (noun === undefined) return base;
  return `${base} ${count === 1 ? noun.one : noun.many}`;
}

const sameShares = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((value, index) => Math.abs(value - (b[index] ?? 0)) < 0.00005);

function commonStyle(p: DspProps): CSSProperties | undefined {
  const style: CSSProperties = {};
  if (p["hidden"] === true) style.display = "none";
  const grow = num(p["grow"]);
  if (grow !== undefined) style.flexGrow = grow;
  const shrink = num(p["shrink"]);
  if (shrink !== undefined) style.flexShrink = shrink;
  const basis = p["basis"];
  if (typeof basis === "number" && Number.isFinite(basis)) style.flexBasis = `${basis * 100}%`;
  else if (basis === "content") {
    style.flexBasis = "auto";
    style.flexShrink = 0;
  }
  const min = object(p["min"]);
  if (min !== undefined) {
    const w = extentCss(min["w"]);
    const h = extentCss(min["h"]);
    if (w !== undefined) style.minWidth = w;
    if (h !== undefined) style.minHeight = h;
  }
  const max = object(p["max"]);
  if (max !== undefined) {
    const w = extentCss(max["w"]);
    const h = extentCss(max["h"]);
    if (w !== undefined) style.maxWidth = w;
    if (h !== undefined) style.maxHeight = h;
  }
  return Object.keys(style).length === 0 ? undefined : style;
}

function clips(p: DspProps): boolean {
  const max = object(p["max"]);
  return max !== undefined && extentCss(max["h"]) !== undefined;
}

interface DragState {
  readonly pointerId: number;
  readonly at: number;
  readonly startX: number;
  readonly startY: number;
  readonly origin: readonly number[];
  readonly shares: readonly number[];
  readonly mins: readonly number[];
  readonly span: number;
}

interface SplitMemory {
  readonly sizesKey: string;
  readonly shares: readonly number[];
}

const splitMemories = new WeakMap<object, Map<string, SplitMemory>>();
const looseSplitMemories = new Map<string, SplitMemory>();

function splitMemoryOf(send: ((event: Record<string, unknown>) => void) | undefined): Map<string, SplitMemory> {
  if (send === undefined) return looseSplitMemories;
  let memory = splitMemories.get(send);
  if (memory === undefined) {
    memory = new Map();
    splitMemories.set(send, memory);
  }
  return memory;
}

function savedShares(
  memory: ReadonlyMap<string, SplitMemory>,
  identity: string,
  sizesKey: string,
): readonly number[] | undefined {
  const saved = memory.get(identity);
  return saved !== undefined && saved.sizesKey === sizesKey ? saved.shares : undefined;
}

export function Split({ node, panes }: { readonly node: DspNode; readonly panes: readonly ReactNode[] }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: SplitVariant = p["variant"] === "gutter" || p["variant"] === "tiles" ? p["variant"] : "hairline";
  const dir: SplitDir = p["dir"] === "col" ? "col" : "row";
  const count = panes.length;
  const identity = str(p["key"]) ?? node.id;
  const initial = normalizeSizes(p["sizes"], count);
  const sizesKey = JSON.stringify(initial);
  const grow = num(p["grow"]) ?? 0;
  const minProp = p["min"];
  const paneMins = Array.from({ length: count }, (_, index) =>
    extentCss(Array.isArray(minProp) ? minProp[index] : minProp),
  );
  const height = extentCss(p["h"]) ?? (dir === "col" ? extentCss("12lines") : undefined);
  const active = num(p["active"]);
  const activeHandle = active !== undefined && Number.isInteger(active) ? active : undefined;
  const memory = splitMemoryOf(surface?.send);
  const [dragged, setDragged] = useState<{
    readonly identity: string;
    readonly sizesKey: string;
    readonly shares: readonly number[];
  } | null>(() => {
    const saved = savedShares(memory, identity, sizesKey);
    return saved === undefined ? null : { identity, sizesKey, shares: saved };
  });
  const [held, setHeld] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef({ identity, sizesKey });
  const shares =
    dragged !== null && dragged.identity === identity && dragged.sizesKey === sizesKey ? dragged.shares : initial;

  useEffect(() => {
    const source = sourceRef.current;
    if (source.identity === identity && source.sizesKey === sizesKey) return;
    sourceRef.current = { identity, sizesKey };
    memory.delete(source.identity);
    const saved = savedShares(memory, identity, sizesKey);
    if (saved === undefined) {
      memory.delete(identity);
      setDragged(null);
    } else {
      setDragged({ identity, sizesKey, shares: saved });
    }
  }, [identity, sizesKey, memory]);

  const remember = (next: readonly number[]): void => {
    memory.set(identity, { sizesKey, shares: next });
    setDragged({ identity, sizesKey, shares: next });
  };

  const dragContext = (): { readonly span: number; readonly mins: readonly number[] } | null => {
    const box = boxRef.current;
    if (box === null) return null;
    const rect = box.getBoundingClientRect();
    const span = dir === "row" ? rect.width : rect.height;
    if (span <= 0) return null;
    const computed = getComputedStyle(box);
    const cellWidth = Number.parseFloat(computed.getPropertyValue("--sf-cw")) || 8;
    const lineHeight = Number.parseFloat(computed.getPropertyValue("--sf-lh")) || 17;
    return { span, mins: paneMinFractions(minProp, count, span, cellWidth, lineHeight) };
  };

  const beginDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || dragRef.current !== null) return;
    const context = dragContext();
    if (context === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = clampShares(shares, context.mins);
    dragRef.current = {
      pointerId: event.pointerId,
      at,
      startX: event.clientX,
      startY: event.clientY,
      origin,
      shares: origin,
      mins: context.mins,
      span: context.span,
    };
    setHeld(at);
    if (!sameShares(origin, shares)) remember(origin);
  };

  const moveDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    const offset = dir === "row" ? event.clientX - drag.startX : event.clientY - drag.startY;
    const next = dragShares(drag.origin, at, offset / drag.span, drag.mins);
    if (sameShares(next, drag.shares)) return;
    dragRef.current = { ...drag, shares: next };
    remember(next);
  };

  const endDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    const final = roundShares(drag.shares);
    if (!sameShares(final, roundShares(drag.origin))) {
      surface?.send({ ev: "change", id: node.id, value: final });
    }
  };

  const cancelDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    if (sameShares(drag.origin, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(drag.origin);
    }
  };

  const resetSizes = (): void => {
    const context = dragContext();
    if (context === null) return;
    const target = clampShares(initial, context.mins);
    const current = clampShares(shares, context.mins);
    if (sameShares(roundShares(target), roundShares(current))) return;
    if (sameShares(target, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(target);
    }
    surface?.send({ ev: "change", id: node.id, value: roundShares(target) });
  };

  return (
    <div
      className={cn("sf-split flex min-w-0 flex-col", held !== null && "held", clips(p) && "overflow-hidden")}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      data-dir={dir}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
      data-tone={str(p["tone"])}
    >
      <div
        ref={boxRef}
        className={cn(
          "flex min-h-0 min-w-0",
          dir === "row" ? "flex-row" : "flex-col",
          grow > 0 && height === undefined && "flex-1",
          variant === "hairline" && "overflow-hidden rounded-lg border border-border bg-card",
        )}
        style={height === undefined ? undefined : { height }}
      >
        {panes.map((pane, at) => {
          const firstShare = shares[at] ?? 0;
          const secondShare = shares[at + 1] ?? 0;
          const isHeld = held === at || activeHandle === at;
          return (
            <Fragment key={at}>
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-col",
                  variant !== "hairline" && "rounded-lg border border-border bg-card",
                )}
                style={{
                  flexGrow: firstShare,
                  flexBasis: 0,
                  minWidth: dir === "row" ? paneMins[at] : undefined,
                  minHeight: dir === "col" ? paneMins[at] : undefined,
                }}
              >
                <div className="min-h-0 min-w-0 flex-auto overflow-auto px-3 py-2.5">{pane}</div>
              </div>
              {at < count - 1 ? (
                <div
                  role="separator"
                  aria-orientation={dir === "row" ? "vertical" : "horizontal"}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(firstShare * 100)}
                  aria-label="Resize panes"
                  onPointerDown={(event) => beginDrag(at, event)}
                  onPointerMove={(event) => moveDrag(at, event)}
                  onPointerUp={(event) => endDrag(at, event)}
                  onPointerCancel={(event) => cancelDrag(at, event)}
                  onLostPointerCapture={(event) => cancelDrag(at, event)}
                  onDoubleClick={resetSizes}
                  className={cn(
                    "group relative z-10 flex shrink-0 touch-none items-center justify-center",
                    dir === "row" ? "cursor-col-resize" : "cursor-row-resize",
                    variant === "hairline" &&
                      cn(
                        "bg-border transition-colors duration-150 group-hover:bg-primary/50 motion-reduce:transition-none",
                        isHeld && "bg-primary",
                        dir === "row" ? "w-px self-stretch" : "h-px w-full",
                      ),
                    variant === "gutter" && (dir === "row" ? "w-1.5" : "h-1.5 w-full"),
                    variant === "tiles" && (dir === "row" ? "w-2" : "h-2 w-full"),
                  )}
                >
                  {variant === "hairline" ? (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute",
                          dir === "row"
                            ? "-left-1.5 -right-1.5 inset-y-0 cursor-col-resize"
                            : "-bottom-1.5 -top-1.5 inset-x-0 cursor-row-resize",
                        )}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm transition duration-200 ease-out motion-reduce:transition-none",
                          isHeld
                            ? "scale-100 opacity-100"
                            : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100",
                          dir === "row" ? "h-6 w-0.5" : "h-0.5 w-6",
                        )}
                      />
                    </>
                  ) : null}
                  {variant === "gutter" ? (
                    <span
                      aria-hidden="true"
                      className={cn("grid gap-0.5", dir === "row" ? "grid-cols-2" : "grid-cols-3")}
                    >
                      {Array.from({ length: 6 }, (_, dot) => (
                        <span
                          key={dot}
                          className={cn(
                            "size-0.5 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                            isHeld ? "bg-primary" : "bg-muted-foreground/40 group-hover:bg-muted-foreground/70",
                          )}
                        />
                      ))}
                    </span>
                  ) : null}
                  {variant === "tiles" ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute rounded-full bg-primary transition-opacity duration-150 motion-reduce:transition-none",
                        isHeld ? "opacity-100" : "opacity-0 group-hover:opacity-60",
                        dir === "row"
                          ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
                          : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
                      )}
                    />
                  ) : null}
                  {isHeld ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-card/90 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-foreground shadow-sm backdrop-blur-sm"
                    >
                      {Math.round(firstShare * 100)}% <span className="text-muted-foreground">│</span>{" "}
                      {Math.round(secondShare * 100)}%
                    </span>
                  ) : null}
                </div>
              ) : null}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

interface Metrics {
  readonly top: number;
  readonly left: number;
  readonly viewW: number;
  readonly viewH: number;
  readonly contentW: number;
  readonly contentH: number;
  readonly belowCount: number;
  readonly partial: boolean;
  readonly edgeUp: boolean;
  readonly edgeDown: boolean;
}

const ZERO_METRICS: Metrics = {
  top: 0,
  left: 0,
  viewW: 0,
  viewH: 0,
  contentW: 0,
  contentH: 0,
  belowCount: 0,
  partial: false,
  edgeUp: false,
  edgeDown: false,
};

function sameMetrics(a: Metrics, b: Metrics): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.viewW === b.viewW &&
    a.viewH === b.viewH &&
    a.contentW === b.contentW &&
    a.contentH === b.contentH &&
    a.belowCount === b.belowCount &&
    a.partial === b.partial &&
    a.edgeUp === b.edgeUp &&
    a.edgeDown === b.edgeDown
  );
}

const GAPS: Readonly<Record<string, string>> = {
  none: "gap-0",
  xs: "gap-0.5",
  sm: "gap-1.5",
  md: "gap-2.5",
  lg: "gap-4",
};

function glide(view: HTMLDivElement, top: number): void {
  const behavior: ScrollBehavior =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (typeof view.scrollTo === "function") view.scrollTo({ top, behavior });
  else view.scrollTop = top;
}

export function Scroll({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: ScrollVariant = p["variant"] === "fade" ? "fade" : "bar";
  const sticking = p["stick"] === "end";
  const barMode = p["bar"] === "always" ? "always" : "auto";
  const gapClass = GAPS[str(p["gap"]) ?? ""] ?? "gap-0";
  const noun = nounOf(p["noun"]);
  const report = p["report"] === true;
  const boundary = object(p["max"]);
  const bound = boundary === undefined ? undefined : extentCss(boundary["h"]);
  const pinProp = typeof p["pinned"] === "boolean" ? p["pinned"] : undefined;
  const pinKey = pinProp === undefined ? "default" : String(pinProp);
  const [pin, setPin] = useState<{ readonly key: string; readonly value: boolean } | null>(null);
  const pinned = !sticking ? true : pin !== null && pin.key === pinKey ? pin.value : (pinProp ?? true);
  const [metrics, setMetrics] = useState<Metrics>(ZERO_METRICS);
  const [unseen, setUnseen] = useState<readonly string[]>([]);
  const [barShown, setBarShown] = useState(false);
  const [hover, setHover] = useState(false);
  const [draggingBar, setDraggingBar] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const prevIdsRef = useRef<readonly string[] | null>(null);
  const autoScrollRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const barDragRef = useRef<{ readonly pointerId: number } | null>(null);
  const scrollableRef = useRef(false);
  const pinKeyRef = useRef(pinKey);

  const measure = (): void => {
    const view = viewRef.current;
    if (view === null) return;
    const below = view.scrollHeight - view.scrollTop - view.clientHeight;
    const viewRect = view.getBoundingClientRect();
    let belowCount = 0;
    for (const child of view.children) {
      if (child.getBoundingClientRect().top >= viewRect.bottom - 1) belowCount += 1;
    }
    const next: Metrics = {
      top: view.scrollTop,
      left: view.scrollLeft,
      viewW: view.clientWidth,
      viewH: view.clientHeight,
      contentW: view.scrollWidth,
      contentH: view.scrollHeight,
      belowCount,
      partial: below > 1 && belowCount === 0,
      edgeUp: view.scrollTop > 1,
      edgeDown: below > 1,
    };
    setMetrics((previous) => (sameMetrics(previous, next) ? previous : next));
  };

  const flashBar = (): void => {
    const view = viewRef.current;
    if (view === null || view.scrollHeight <= view.clientHeight + 1) return;
    setBarShown(true);
    if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      setBarShown(false);
    }, 900);
  };

  const scheduleReport = (view: HTMLDivElement): void => {
    if (!report) return;
    if (reportTimerRef.current !== null) clearTimeout(reportTimerRef.current);
    reportTimerRef.current = setTimeout(() => {
      reportTimerRef.current = null;
      surface?.send({
        ev: "scroll",
        id: node.id,
        value: {
          top: view.scrollTop,
          left: view.scrollLeft,
          view: { w: view.clientWidth, h: view.clientHeight },
          content: { w: view.scrollWidth, h: view.scrollHeight },
        },
      });
    }, 120);
  };

  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const view = event.currentTarget;
    if (autoScrollRef.current) {
      autoScrollRef.current = false;
      measure();
      return;
    }
    const atEnd = view.scrollHeight - view.scrollTop - view.clientHeight <= 1;
    measure();
    if (barMode === "auto") flashBar();
    if (sticking) {
      if (atEnd) {
        if (!pinned) setPin({ key: pinKey, value: true });
        if (unseen.length > 0) setUnseen([]);
      } else if (pinned) {
        setPin({ key: pinKey, value: false });
      } else if (unseen.length > 0) {
        const viewRect = view.getBoundingClientRect();
        const ids = node.c.map((child) => child.id);
        const remaining = unseen.filter((id) => {
          const index = ids.indexOf(id);
          const element = index < 0 ? null : view.children.item(index);
          return element === null || element.getBoundingClientRect().top >= viewRect.bottom - 1;
        });
        if (remaining.length !== unseen.length) setUnseen(remaining);
      }
    }
    scheduleReport(view);
  };

  const beginBar = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const view = viewRef.current;
    if (view === null) return;
    const track = event.currentTarget;
    track.setPointerCapture(event.pointerId);
    barDragRef.current = { pointerId: event.pointerId };
    setDraggingBar(true);
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
    const thumbFraction = view.scrollHeight <= 0 ? 1 : view.clientHeight / view.scrollHeight;
    const span = 1 - thumbFraction;
    const position = span <= 0 ? 0 : (ratio - thumbFraction / 2) / span;
    view.scrollTop = Math.min(Math.max(position, 0), 1) * (view.scrollHeight - view.clientHeight);
  };

  const moveBar = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = barDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const view = viewRef.current;
    if (view === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
    const thumbFraction = view.scrollHeight <= 0 ? 1 : view.clientHeight / view.scrollHeight;
    const span = 1 - thumbFraction;
    const position = span <= 0 ? 0 : (ratio - thumbFraction / 2) / span;
    view.scrollTop = Math.min(Math.max(position, 0), 1) * (view.scrollHeight - view.clientHeight);
  };

  const endBar = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = barDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    barDragRef.current = null;
    setDraggingBar(false);
  };

  const jumpEnd = (): void => {
    const view = viewRef.current;
    setPin({ key: pinKey, value: true });
    setUnseen([]);
    if (view !== null) view.scrollTop = view.scrollHeight;
  };

  const pageDown = (): void => {
    const view = viewRef.current;
    if (view === null) return;
    const target = Math.min(view.scrollTop + view.clientHeight * 0.85, view.scrollHeight);
    glide(view, target);
  };

  useEffect(
    () => () => {
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
      if (reportTimerRef.current !== null) clearTimeout(reportTimerRef.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return undefined;
    if (pinKeyRef.current !== pinKey) {
      pinKeyRef.current = pinKey;
      if (sticking && pinProp === false) {
        if (view.scrollTop !== 0) {
          autoScrollRef.current = true;
          view.scrollTop = 0;
        }
        if (unseen.length > 0) setUnseen([]);
      }
    }
    const ids = node.c.map((child) => child.id);
    const previous = prevIdsRef.current;
    if (previous === null) prevIdsRef.current = ids;
    else if (previous.length !== ids.length || previous.some((id, index) => id !== ids[index])) {
      prevIdsRef.current = ids;
      if (pinned) {
        if (unseen.length > 0) setUnseen([]);
      } else {
        const known = new Set(previous);
        const viewRect = view.getBoundingClientRect();
        const added = ids.filter((id, index) => {
          if (known.has(id)) return false;
          const element = view.children.item(index);
          return element === null || element.getBoundingClientRect().top >= viewRect.bottom - 1;
        });
        if (added.length > 0) {
          setUnseen((current) => {
            const currentSet = new Set(current);
            return [...current, ...added.filter((id) => !currentSet.has(id))];
          });
        }
      }
    }
    const keepEnd = (): void => {
      if (sticking && pinned) {
        const end = view.scrollHeight - view.clientHeight;
        if (end > 0 && Math.abs(view.scrollTop - end) > 0.5) {
          autoScrollRef.current = true;
          view.scrollTop = end;
        }
      }
      measure();
    };
    keepEnd();
    const scrollable = view.scrollHeight > view.clientHeight + 1;
    const wasScrollable = scrollableRef.current;
    scrollableRef.current = scrollable;
    if (scrollable && !wasScrollable && barMode === "auto") flashBar();
    if (!scrollable && barShown) setBarShown(false);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keepEnd);
    if (observer !== null) {
      observer.observe(view);
      for (const child of view.children) observer.observe(child);
    }
    return () => {
      observer?.disconnect();
    };
  });

  const can = metrics.contentH > metrics.viewH + 1;
  const barVisible = can && (barMode === "always" || hover || barShown || draggingBar);
  const thumbHeight = can ? Math.max((metrics.viewH / metrics.contentH) * 100, 6) : 0;
  const thumbTop = can
    ? Math.min(Math.max((metrics.top / metrics.contentH) * 100, 0), Math.max(0, 100 - thumbHeight))
    : 0;
  const chipShown = variant === "fade" && metrics.edgeDown && !(sticking && !pinned);
  const pillShown = sticking && !pinned && can && (metrics.edgeDown || unseen.length > 0);
  const stops: string[] = [];
  if (metrics.edgeUp) stops.push("transparent 0", "black 16px");
  else stops.push("black 0");
  if (metrics.edgeDown) stops.push("black calc(100% - 16px)", "transparent 100%");
  else stops.push("black 100%");
  const mask =
    variant === "fade" && (metrics.edgeUp || metrics.edgeDown)
      ? `linear-gradient(to bottom, ${stops.join(", ")})`
      : undefined;
  const viewStyle: CSSProperties | undefined =
    bound === undefined && mask === undefined
      ? undefined
      : {
          ...(bound === undefined ? {} : { maxHeight: bound }),
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };
  const chipUnit = noun === undefined ? undefined : metrics.belowCount === 1 ? noun.one : noun.many;
  const chipLabel = metrics.partial ? "More" : nounLabel(metrics.belowCount, "more", noun);
  const pillUnit = noun === undefined ? undefined : unseen.length === 1 ? noun.one : noun.many;
  const pillWords = pillUnit === undefined ? "new" : `new ${pillUnit}`;
  const pillLabel = unseen.length === 0 ? "Jump to latest" : `${nounLabel(unseen.length, "new", noun)}, jump to latest`;

  return (
    <div
      className={cn(
        "sf-scroll relative flex min-h-0 min-w-0 flex-col",
        variant === "fade" && "fade",
        sticking && "stick",
        can && "can",
        clips(p) && "overflow-hidden",
      )}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
      data-tone={str(p["tone"])}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <div
        ref={viewRef}
        role={sticking ? "log" : undefined}
        onScroll={onScroll}
        className={cn(
          "sf-scroll-view flex flex-auto min-h-0 min-w-0 flex-col overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          gapClass,
          variant === "fade" && metrics.edgeUp && "up",
          variant === "fade" && metrics.edgeDown && "down",
        )}
        style={viewStyle}
      >
        {children}
      </div>
      {can ? (
        <div
          aria-hidden="true"
          onPointerDown={beginBar}
          onPointerMove={moveBar}
          onPointerUp={endBar}
          onPointerCancel={endBar}
          onLostPointerCapture={endBar}
          className={cn(
            "absolute inset-y-0 right-0 z-10 w-3 touch-none",
            barVisible ? "cursor-pointer" : "pointer-events-none",
          )}
        >
          <div
            className={cn(
              "absolute right-0.5 rounded-full bg-muted-foreground/40 transition-[width,opacity,background-color] duration-150 motion-reduce:transition-none",
              barVisible ? "opacity-100" : "opacity-0",
              hover || draggingBar ? "w-2 bg-muted-foreground/60" : "w-1.5",
            )}
            style={{ top: `${thumbTop}%`, height: `${thumbHeight}%` }}
          />
        </div>
      ) : null}
      {chipShown ? (
        <button
          type="button"
          aria-label={`${chipLabel}, scroll down`}
          onClick={pageDown}
          className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1 rounded-full border border-border bg-card/85 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm transition duration-150 motion-reduce:transition-none"
        >
          {metrics.partial ? (
            <span>More</span>
          ) : (
            <>
              <span className="font-mono tabular-nums">{metrics.belowCount}</span>
              <span>{chipUnit === undefined ? "more" : `more ${chipUnit}`}</span>
            </>
          )}
          <Glyph name="arrow-down" size={11} />
        </button>
      ) : null}
      {pillShown ? (
        <button
          type="button"
          aria-label={pillLabel}
          onClick={jumpEnd}
          className={cn(
            "sf-scroll-jump absolute bottom-2 right-2 z-20 inline-flex items-center justify-center gap-1 rounded-full border border-border bg-primary text-primary-foreground shadow-sm transition duration-150 motion-reduce:transition-none",
            unseen.length === 0 ? "size-7" : "px-2.5 py-1 text-[11px] font-medium",
          )}
        >
          <Glyph name="arrow-down" size={12} />
          {unseen.length === 0 ? null : (
            <>
              <span className="font-mono tabular-nums">{unseen.length}</span>
              <span>{pillWords}</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  const variant: EmptyVariant = p["variant"] === "inline" ? "inline" : p["variant"] === "drop" ? "drop" : "center";
  const tone = str(p["tone"]);
  const flagged = tone === "error" || tone === "warning";
  const iconProp = str(p["icon"]);
  const fallback = flagged ? "warn" : variant === "inline" ? "info" : variant === "drop" ? "file-plus" : "inbox";
  const icon = iconProp ?? fallback;
  const hasTitle = spansText(p["title"]) !== "";
  const hasText = spansText(p["text"]) !== "";
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    setArrived(true);
  }, []);

  const iconTone = tone === "error" ? "text-destructive" : tone === "warning" ? "text-brand" : "text-muted-foreground";
  const wellTone = tone === "error" ? "bg-destructive/10" : tone === "warning" ? "bg-brand/10" : "bg-muted";
  const glyph = icon === "" ? null : <Glyph name={icon} size={variant === "inline" ? 15 : 20} className={iconTone} />;
  const copy =
    hasTitle || hasText ? (
      <div
        className={cn(
          "min-w-0",
          variant === "inline" ? "flex flex-1 items-baseline gap-2" : "flex flex-col items-center gap-1",
        )}
      >
        {hasTitle ? (
          <div
            className={cn(
              "text-sm font-semibold leading-snug",
              variant === "inline" && cn("text-[13px]", hasText && "shrink-0"),
            )}
          >
            <Spans value={p["title"]} />
          </div>
        ) : null}
        {hasText ? (
          <div
            className={cn(
              "text-[13px] text-muted-foreground",
              variant === "inline" ? "min-w-0 truncate" : "max-w-prose",
            )}
          >
            <Spans value={p["text"]} />
          </div>
        ) : null}
      </div>
    ) : null;
  const acts =
    node.c.length === 0 ? null : (
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          variant === "inline" ? "ml-auto shrink-0 gap-1.5" : "justify-center",
        )}
      >
        {children}
      </div>
    );
  const rootClass = cn(
    "sf-empty min-w-0 transition duration-150 ease-out motion-reduce:transition-none",
    arrived ? "opacity-100" : "opacity-0 motion-reduce:opacity-100",
    variant === "center" && "flex flex-col items-center justify-center gap-2 px-4 py-6 text-center",
    variant === "inline" && cn("flex min-w-0", p["frame"] === true && "framed rounded-lg border border-border bg-card"),
    variant === "drop" &&
      cn(
        "rounded-lg border border-dashed px-4 py-5",
        p["over"] === true && "over border-primary bg-primary/5",
        tone === "error" && p["over"] !== true && "border-destructive/60",
        tone === "warning" && p["over"] !== true && "border-brand/60",
      ),
    clips(p) && "overflow-hidden",
  );

  let inner: ReactNode;
  if (variant === "inline") {
    inner = (
      <div className={cn("flex min-w-0 flex-1 items-center gap-2.5", p["frame"] === true ? "px-3 py-2" : "py-1")}>
        {glyph === null ? null : (
          <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center">
            {glyph}
          </span>
        )}
        {copy}
        {acts}
      </div>
    );
  } else {
    const iconBox =
      glyph === null ? null : variant === "center" ? (
        <span
          aria-hidden="true"
          className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-full", wellTone)}
        >
          {glyph}
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card shadow-sm",
            wellTone,
          )}
        >
          {glyph}
        </span>
      );
    inner = (
      <div className="flex min-w-0 flex-col items-center justify-center gap-2 text-center">
        {iconBox}
        {copy}
        {acts}
      </div>
    );
  }

  return (
    <div
      role="status"
      className={rootClass}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      data-tone={tone}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
    >
      {inner}
    </div>
  );
}
