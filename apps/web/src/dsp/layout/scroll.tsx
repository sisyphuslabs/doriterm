import { cn } from "@doriface/ui";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type UIEvent } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { object, str } from "../props.ts";
import { type ScrollVariant, extentCss, nounOf } from "./sizes.ts";
import { commonStyle, clips } from "./box.ts";
import { ScrollBar } from "./scroll-bar.tsx";
import { JumpToEnd, MoreBelow } from "./scroll-more.tsx";
import { type Metrics, ZERO_METRICS, sameMetrics, GAPS, edgeMask, glide, metricsOf } from "./scroll-metrics.ts";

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
  const viewRef = useRef<HTMLDivElement>(null);
  const prevIdsRef = useRef<readonly string[] | null>(null);
  /** Where this last moved the view itself. A scroll that ends elsewhere is the person's, also within the same frame. */
  const movedToRef = useRef<number | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollableRef = useRef(false);
  const pinKeyRef = useRef(pinKey);
  /** `pinned` as the person last left it: what runs before the next render must not take them back to the end. */
  const pinnedNow = useRef(pinned);
  useLayoutEffect(() => {
    pinnedNow.current = pinned;
  }, [pinned, pin, pinKey]);
  const pinTo = (value: boolean): void => {
    pinnedNow.current = value;
    setPin({ key: pinKey, value });
  };

  const measure = (): void => {
    const view = viewRef.current;
    if (view === null) return;
    const next = metricsOf(view);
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
    const movedTo = movedToRef.current;
    movedToRef.current = null;
    if (movedTo !== null && Math.abs(view.scrollTop - movedTo) <= 1) {
      measure();
      return;
    }
    const atEnd = view.scrollHeight - view.scrollTop - view.clientHeight <= 1;
    measure();
    if (barMode === "auto") flashBar();
    if (sticking) {
      if (atEnd) {
        if (!pinned) pinTo(true);
        if (unseen.length > 0) setUnseen([]);
      } else if (pinned) {
        pinTo(false);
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

  const jumpEnd = (): void => {
    const view = viewRef.current;
    pinTo(true);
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
          movedToRef.current = 0;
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
      if (sticking && pinnedNow.current) {
        const end = view.scrollHeight - view.clientHeight;
        if (end > 0 && Math.abs(view.scrollTop - end) > 0.5) {
          movedToRef.current = end;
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
  const chipShown = variant === "fade" && metrics.edgeDown && !(sticking && !pinned);
  const pillShown = sticking && !pinned && can && (metrics.edgeDown || unseen.length > 0);
  const mask = variant === "fade" ? edgeMask(metrics) : undefined;
  const viewStyle: CSSProperties | undefined =
    bound === undefined && mask === undefined
      ? undefined
      : {
          ...(bound === undefined ? {} : { maxHeight: bound }),
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };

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
        <ScrollBar
          viewRef={viewRef}
          metrics={metrics}
          shown={barMode === "always" || hover || barShown}
          hover={hover}
        />
      ) : null}
      {chipShown ? <MoreBelow metrics={metrics} noun={noun} onPress={pageDown} /> : null}
      {pillShown ? <JumpToEnd unseen={unseen.length} noun={noun} onPress={jumpEnd} /> : null}
    </div>
  );
}
