import { cn } from "@doriface/ui";
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { leavePill, movePill } from "./tab-motion.ts";

/** Android draws a press as Material 3's state layer behind the icon; elsewhere the face dims and shrinks, as iOS does. */
const MATERIAL = typeof navigator !== "undefined" && /Android/.test(navigator.userAgent);

// The tab is the hit box and never changes size; the press shows on its face. Tap highlight, text selection and the
// long-press callout are the browser's, not a tab bar's.
const ITEM = cn(
  "group relative flex min-h-(--control) min-w-0 flex-1 flex-col items-center justify-center rounded-md text-xs text-muted-foreground",
  "outline-none hover:text-foreground [-webkit-tap-highlight-color:transparent] [&_svg:not([data-slot=spinner])]:size-5",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
  "aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
);

// Pressed shows in the next frame with no transition in; let go, it eases back over --duration-micro.
const FACE = cn(
  "flex flex-col items-center gap-0.5 transition-[scale,opacity] duration-(--duration-micro) ease-(--ease-out)",
  "group-data-pressed:duration-0",
  !MATERIAL && "group-data-pressed:scale-[0.88] group-data-pressed:opacity-60",
);

const STATE_LAYER = cn(
  "pointer-events-none absolute -inset-x-2 -inset-y-1 rounded-full bg-foreground opacity-0",
  "transition-opacity duration-(--duration-micro) ease-(--ease-out) group-data-pressed:opacity-12 group-data-pressed:duration-0",
);

// Written straight onto the tab, not through React state, so the press paints in the frame after the touch.
const press = (event: PointerEvent<HTMLButtonElement>): void => {
  if (event.button === 0) event.currentTarget.dataset["pressed"] = "";
};
const release = (event: PointerEvent<HTMLButtonElement>): void => {
  delete event.currentTarget.dataset["pressed"];
};

export interface BottomTab<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon: ReactNode;
  /** The accessible name, when it says more than the label (how many need you). */
  readonly name?: string | undefined;
  readonly mark?: ReactNode;
}

/**
 * The pill under the current tab's icon. It travels to a tab as that tab is pressed, before the route lands, and from
 * there follows the route; a press while it travels retargets it from where it is drawn (tab-motion.ts).
 */
function usePill<T extends string>(bar: string, values: readonly T[], current: T) {
  const nav = useRef<HTMLElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  // A pressed tab leads the route only until the route next changes, whichever way (it lands, or Back goes elsewhere).
  const [pressed, setPressed] = useState<T | null>(null);
  const [shown, setShown] = useState(current);
  if (shown !== current) {
    setShown(current);
    setPressed(null);
  }
  const target = pressed ?? current;
  const place = (animate: boolean): void => {
    const icon = nav.current?.querySelectorAll<HTMLElement>("[data-slot=tab-icon]")[values.indexOf(target)];
    if (pill.current !== null && icon !== undefined) movePill(bar, pill.current, icon, animate);
  };
  const latest = useRef(place);
  latest.current = place;

  useLayoutEffect(() => {
    const element = pill.current;
    let width = nav.current?.offsetWidth ?? 0;
    // A new width (rotation, a split screen) moves the tabs: the pill follows without travel.
    const resized = new ResizeObserver(() => {
      const now = nav.current?.offsetWidth ?? 0;
      if (now !== width) latest.current(false);
      width = now;
    });
    if (nav.current !== null) resized.observe(nav.current);
    return () => {
      resized.disconnect();
      if (element !== null) leavePill(bar, element);
    };
  }, [bar]);
  useLayoutEffect(() => latest.current(true), [target]);

  return { nav, pill, target, choose: (to: T) => setPressed(to === current ? null : to) };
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
  const { nav, pill, target, choose } = usePill(
    label,
    tabs.map((tab) => tab.value),
    current,
  );
  return (
    <nav
      ref={nav}
      aria-label={label}
      data-feel={MATERIAL ? "material" : "ios"}
      className="relative flex shrink-0 touch-manipulation items-stretch gap-1 border-t border-border bg-chrome px-2 pt-1 pb-[max(0.25rem,var(--safe-bottom))] select-none [-webkit-touch-callout:none]"
    >
      <span
        ref={pill}
        aria-hidden
        data-slot="tab-pill"
        className="pointer-events-none absolute top-0 left-0 h-8 w-14 rounded-full bg-selected"
      />
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          className={ITEM}
          aria-label={tab.name ?? tab.label}
          aria-current={target === tab.value ? "page" : undefined}
          onPointerDown={press}
          onPointerUp={release}
          onPointerCancel={release}
          onPointerLeave={release}
          onClick={() => {
            choose(tab.value);
            onTab(tab.value);
          }}
        >
          <span aria-hidden data-slot="tab-face" className={FACE}>
            <span data-slot="tab-icon" className="relative flex h-6 w-10 items-end justify-center">
              {MATERIAL ? <span data-slot="tab-state-layer" className={STATE_LAYER} /> : null}
              {tab.icon}
              {tab.mark}
            </span>
            <span>{tab.label}</span>
          </span>
        </button>
      ))}
    </nav>
  );
}
