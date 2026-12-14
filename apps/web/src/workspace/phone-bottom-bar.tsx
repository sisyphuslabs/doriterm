import { cn } from "@doriface/ui";
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { animateSegmentPanel, animateTabPanel, leavePill, movePill, type PillSlot } from "./tab-motion.ts";

/** Android draws a press as Material 3's state layer behind the icon; elsewhere the face dims and shrinks, as iOS does. */
const MATERIAL = typeof navigator !== "undefined" && /Android/.test(navigator.userAgent);

// The tab is the hit box and never changes size; the press shows on its face. Tap highlight, text selection and the
// long-press callout are the browser's, not a tab bar's.
const ITEM = cn(
  "group relative flex min-h-(--control) min-w-0 flex-1 flex-col items-center justify-center rounded-md text-xs text-muted-foreground",
  "transition-colors duration-(--duration-micro) ease-(--ease-out)",
  "outline-none hover:text-foreground [-webkit-tap-highlight-color:transparent] [&_svg:not([data-slot=spinner])]:size-5",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
  "aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
);

// Pressed shows in the next frame with no transition in; let go, it eases back over --duration-micro.
const FACE = cn(
  "flex flex-col items-center gap-1 transition-[scale,opacity] duration-(--duration-micro) ease-(--ease-out)",
  "group-data-pressed:duration-0",
  !MATERIAL && "group-data-pressed:scale-[0.88] group-data-pressed:opacity-60",
);

const STATE_LAYER = cn(
  "pointer-events-none absolute -inset-x-2 inset-y-0 rounded-full bg-foreground opacity-0",
  "transition-opacity duration-(--duration-micro) ease-(--ease-out) group-data-pressed:opacity-12 group-data-pressed:duration-0",
);

// Written straight onto the tab, not through React state, so the press paints in the frame after the touch.
const press = (event: PointerEvent<HTMLButtonElement>): void => {
  if (event.button === 0) event.currentTarget.dataset["pressed"] = "";
};
const release = (event: PointerEvent<HTMLButtonElement>): void => {
  delete event.currentTarget.dataset["pressed"];
};

/** Where `element`'s layout box sits in `pill`'s positioned parent: offsets, so a pressed face's scale does not move it. */
function layoutOffset(element: HTMLElement, pill: HTMLElement): { readonly x: number; readonly y: number } {
  let x = 0;
  let y = 0;
  for (let at: Element | null = element; at instanceof HTMLElement && at !== pill.offsetParent; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y };
}

/** The pill's place behind each tab's icon, in the tabs' order. */
const slotsOf = (nav: HTMLElement, pill: HTMLElement): readonly PillSlot[] =>
  [...nav.querySelectorAll<HTMLElement>("[data-slot=tab-icon]")].map((icon) => {
    const at = layoutOffset(icon, pill);
    return {
      x: at.x + (icon.offsetWidth - pill.offsetWidth) / 2,
      y: at.y + (icon.offsetHeight - pill.offsetHeight) / 2,
    };
  });

export interface BottomTab<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon: ReactNode;
  /** The accessible name, when it says more than the label (how many need you). */
  readonly name?: string | undefined;
  readonly mark?: ReactNode;
}

/**
 * The pill under the current tab's icon. It follows the route: the press itself shows at once on the tab's face, and the
 * pill travels as the route lands, retargeting from where it is drawn when the route changes again mid-travel
 * (tab-motion.ts). It leads no route of its own, so a screen PushStack keeps or brings back never shows a stale press.
 */
function usePill<T extends string>(bar: string, values: readonly T[], current: T) {
  const nav = useRef<HTMLElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  // Measured by the bar's ResizeObserver, which reports after the browser's own layout and before paint: reading the
  // tabs' offsets there forces no layout, where a layout effect on a screen just built forced one on every mount (#3507).
  // A press itself reads no layout either: it uses these slots.
  const slots = useRef<readonly PillSlot[]>([]);
  // The pill shows only once it has a place: not before the bar is measured, and not on a route that is none of the bar's
  // tabs (Sessions). Its class hides it; placing it shows it.
  const place = (animate: boolean): void => {
    const element = pill.current;
    if (element === null) return;
    const slot = slots.current[values.indexOf(current)];
    element.style.visibility = slot === undefined ? "" : "visible";
    if (slot !== undefined) movePill(bar, element, slot, animate);
  };
  const latest = useRef(place);
  latest.current = place;

  useLayoutEffect(() => {
    const element = pill.current;
    let width: number | null = null;
    const resized = new ResizeObserver(([entry]) => {
      const now = entry?.contentRect.width ?? 0;
      if (now === width || nav.current === null || element === null) return;
      // The first report places the pill (carrying on a move the bar this one replaces drew); a new width (rotation, a
      // split screen) moves the tabs, and the pill follows without travel.
      const first = width === null;
      width = now;
      slots.current = slotsOf(nav.current, element);
      latest.current(first);
    });
    if (nav.current !== null) resized.observe(nav.current);
    return () => {
      resized.disconnect();
      if (element !== null) leavePill(bar, element);
    };
  }, [bar]);
  useLayoutEffect(() => {
    if (slots.current.length > 0) latest.current(true);
  }, [current]);

  return { nav, pill };
}

/**
 * Hosts the content above a persistent bottom tab bar, as a platform tab bar does (#3704): each tab visited stays
 * mounted, so coming back to it finds its scroll position and state where they were. Tabs not in view are stacked in the
 * same cell, invisible and inert (never `display: none`, which drops a scroll position in WebKit). The tab coming into
 * view plays a short compositor-only opacity settle; nothing slides (#3550).
 */
export function TabPanel({
  activeKey,
  keep = true,
  order,
  className,
  children,
}: {
  readonly activeKey: string;
  /** False for a screen in view that is none of the bar's tabs (Sessions): it is dropped once left, never kept. */
  readonly keep?: boolean;
  /** The keys in their segmented control's order: a switch then comes in from the side of the segment picked. */
  readonly order?: readonly string[];
  readonly className?: string;
  /** The tab in view's content; the others keep the content they last showed while hidden. */
  readonly children: ReactNode;
}) {
  const kept = useRef(new Map<string, ReactNode>());
  const transient = useRef<string | null>(null);
  if (transient.current !== null && transient.current !== activeKey) kept.current.delete(transient.current);
  transient.current = keep ? null : activeKey;
  kept.current.set(activeKey, children);
  const panels = useRef(new Map<string, HTMLDivElement>());
  const previous = useRef(activeKey);
  useLayoutEffect(() => {
    if (previous.current === activeKey) return;
    const from = order?.indexOf(previous.current) ?? -1;
    const to = order?.indexOf(activeKey) ?? -1;
    previous.current = activeKey;
    const panel = panels.current.get(activeKey);
    if (panel === undefined) return;
    if (from === -1 || to === -1) animateTabPanel(panel);
    else animateSegmentPanel(panel, to > from ? 1 : -1);
  }, [activeKey, order]);
  return (
    <div
      data-slot="tab-panels"
      className={cn("grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]", className)}
    >
      {[...kept.current].map(([key, node]) => {
        const shown = key === activeKey;
        return (
          <div
            key={key}
            ref={(element) => {
              if (element === null) panels.current.delete(key);
              else panels.current.set(key, element);
            }}
            data-slot="tab-panel"
            data-tab={key}
            aria-hidden={shown ? undefined : true}
            inert={!shown}
            // Touch rows set visibility: visible on their actions, overriding a hidden parent alone.
            className={cn("col-start-1 row-start-1 flex min-h-0 flex-col", !shown && "invisible [&_*]:invisible!")}
          >
            {node}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A phone's bottom tab bar, as a platform's is: a press shows on the tab's face in the next frame (Material's state layer
 * on Android), the pill behind the current icon travels to the tab pressed, and the tab stays the same hit box throughout.
 */
export function BottomBar<T extends string>({
  label,
  tabs,
  current,
  onTab,
}: {
  readonly label: string;
  readonly tabs: readonly BottomTab<T>[];
  readonly current: T;
  readonly onTab: (tab: T) => void;
}) {
  const { nav, pill } = usePill(
    label,
    tabs.map((tab) => tab.value),
    current,
  );
  return (
    <nav
      ref={nav}
      aria-label={label}
      data-feel={MATERIAL ? "material" : "ios"}
      className="relative flex shrink-0 touch-manipulation items-stretch gap-1 border-t border-border bg-chrome px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))] select-none [-webkit-touch-callout:none]"
    >
      <span
        ref={pill}
        aria-hidden
        data-slot="tab-pill"
        // Hidden, not removed, until placed: its box is measured to put it under a tab (usePill).
        className="pointer-events-none invisible absolute top-0 left-0 h-7 w-14 rounded-full bg-selected"
      />
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          className={ITEM}
          aria-label={tab.name ?? tab.label}
          aria-current={current === tab.value ? "page" : undefined}
          onPointerDown={press}
          onPointerUp={release}
          onPointerCancel={release}
          onPointerLeave={release}
          onClick={() => onTab(tab.value)}
        >
          <span aria-hidden data-slot="tab-face" className={FACE}>
            <span data-slot="tab-icon" className="relative flex h-7 w-10 items-center justify-center">
              {MATERIAL ? <span data-slot="tab-state-layer" className={STATE_LAYER} /> : null}
              {tab.icon}
              {tab.mark}
            </span>
            <span className="leading-tight">{tab.label}</span>
          </span>
        </button>
      ))}
    </nav>
  );
}
