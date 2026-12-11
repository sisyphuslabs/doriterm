import { MOTION, reducedMotion } from "@doriface/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { cancelLeave } from "./leave-motion.ts";
import { motionsOf } from "./motion-target.ts";
import { setSidebarMoving } from "./sidebar-moving.ts";

const SIDEBAR = 'aside[aria-label="Workspace"]';
const TABBAR = ":scope > [data-titlebar]";
const BRAND = "[data-sidebar-brand]";
const SLIDE_SOURCE = {};

/** Brand chrome fades out early over wall time before crossing the stationary toggle (#3586). */
export const SIDEBAR_BRAND_HIDE_KEYFRAMES: Keyframe[] = [
  { opacity: 1, offset: 0, easing: "ease-out" },
  { opacity: 0, offset: 0.25 },
  { opacity: 0, offset: 1 },
];

/** Brand chrome stays hidden in wall time until clear of the stationary toggle (x >= 106 px), then fades in (#3586). */
export const SIDEBAR_BRAND_SHOW_KEYFRAMES: Keyframe[] = [
  { opacity: 0, offset: 0 },
  { opacity: 0, offset: 0.55, easing: "ease-out" },
  { opacity: 1, offset: 1 },
];

/**
 * Compensating start offset (px) for the tab strip inside the sliding content column so the tabs glide monotonically
 * between their open and closed left edges — never teleporting right (leaving a titlebar hole) on Hide, and never
 * teleporting left under the traffic lights and sidebar toggle on Show (#3586).
 */
export function tabBarSlideOffset(beforeLeft: number, afterLeft: number, contentStartX: number): number {
  return beforeLeft - (afterLeft + contentStartX);
}

/** Computes exact start offsets when starting from rest or reversing mid-slide without teleporting (#3586). */
export function retargetedSlide(
  prev: { readonly contentLeft: number; readonly tabLeft: number },
  next: { readonly contentLeft: number; readonly tabLeft: number },
  drawnDelta: { readonly contentX: number; readonly tabX: number },
): { readonly contentStartX: number; readonly tabStartX: number } {
  const drawnContentLeft = prev.contentLeft + drawnDelta.contentX;
  const drawnTabLeft = prev.tabLeft + drawnDelta.contentX + drawnDelta.tabX;
  const contentStartX = drawnContentLeft - next.contentLeft;
  const tabStartX = tabBarSlideOffset(drawnTabLeft, next.tabLeft, contentStartX);
  return { contentStartX, tabStartX };
}

const translateXOf = (element: HTMLElement | null): number => {
  if (element === null) return 0;
  const transform = getComputedStyle(element).transform;
  if (transform === "" || transform === "none") return 0;
  return new DOMMatrixReadOnly(transform).m41;
};

/**
 * Showing or hiding the sidebar on a wide screen slides it and the content beside it on desktop layout timing
 * (`MOTION.layout`). The content's left edge travels with the sidebar while its right edge stays at the window's (its
 * right margin moves with its translate), so its width follows the slide every frame: a local terminal in it reflows
 * as it goes, a networked one keeps its grid, and each sends its host one size once settled (`SIDEBAR_MOVE` ->
 * `GridHold`, #3586). Uses `motionsOf` (`motion-target.ts`) for generation-guarded retargeting on rapid toggle /
 * mid-reverse with zero orphan inline style or leaving ghosts.
 */
export function useSidebarSlide(
  shown: boolean,
  wide: boolean,
  content: RefObject<HTMLElement | null>,
  shell: RefObject<HTMLElement | null>,
): void {
  const width = useRef(0);
  const laid = useRef<{ contentLeft: number; tabLeft: number } | null>(null);
  const last = useRef({ shown, wide });
  const sliding = useRef(false);
  const trackedBar = useRef<HTMLElement | null>(null);
  const resting = useRef<ResizeObserver | null>(null);
  const watched = useRef<readonly (HTMLElement | null)[]>([]);

  const stopAll = (element: HTMLElement | null, shellEl: HTMLElement | null): void => {
    if (element !== null) motionsOf(element).stop();
    if (trackedBar.current !== null) motionsOf(trackedBar.current).stop();
    cancelLeave("sidebar");
    sliding.current = false;
    if (shellEl !== null) delete shellEl.dataset["sidebarSliding"];
    setSidebarMoving(SLIDE_SOURCE, false);
  };

  useEffect(() => () => stopAll(content.current, shell.current), [content, shell]);

  useLayoutEffect(() => {
    const before = last.current;
    last.current = { shown, wide };
    if (before.shown === shown) return;
    const element = content.current;
    const shellEl = shell.current;
    if (
      !wide ||
      !before.wide ||
      element === null ||
      reducedMotion() ||
      !document.documentElement.hasAttribute("data-ready")
    ) {
      stopAll(element, shellEl);
      return;
    }
    const aside = shown ? document.querySelector<HTMLElement>(SIDEBAR) : null;
    if (aside !== null) width.current = aside.getBoundingClientRect().width;
    const travel = width.current;
    if (travel <= 0) {
      stopAll(element, shellEl);
      return;
    }

    const bar = element.querySelector<HTMLElement>(TABBAR);
    trackedBar.current = bar;
    const contentMoves = motionsOf(element);
    const barMoves = bar === null ? null : motionsOf(bar);
    const drawnDelta = sliding.current
      ? { contentX: translateXOf(element), tabX: translateXOf(bar) }
      : { contentX: 0, tabX: 0 };
    const generation = contentMoves.retarget();
    barMoves?.retarget();
    contentMoves.rest();
    barMoves?.rest();
    if (shown) cancelLeave("sidebar");

    const nextContentLeft = element.getBoundingClientRect().left;
    const nextTabLeft = bar?.getBoundingClientRect().left ?? nextContentLeft;
    const prev = laid.current ?? { contentLeft: shown ? 0 : travel, tabLeft: nextTabLeft };
    laid.current = { contentLeft: nextContentLeft, tabLeft: nextTabLeft };
    const { contentStartX, tabStartX } = retargetedSlide(
      prev,
      { contentLeft: nextContentLeft, tabLeft: nextTabLeft },
      drawnDelta,
    );
    if (Math.abs(contentStartX) < 0.5) {
      stopAll(element, shellEl);
      return;
    }

    sliding.current = true;
    setSidebarMoving(SLIDE_SOURCE, true);
    if (shellEl !== null) shellEl.dataset["sidebarSliding"] = "true";

    const timing = MOTION.layout;
    const anims: Animation[] = [];
    if (shown) {
      if (aside !== null) {
        for (const fade of aside.getAnimations()) if (fade instanceof CSSTransition) fade.finish();
        const asideMoves = motionsOf(aside);
        asideMoves.retarget();
        anims.push(
          asideMoves.play(
            aside.animate([{ transform: `translateX(${contentStartX}px)` }, { transform: "none" }], timing),
          ),
        );
        const brand = aside.querySelector<HTMLElement>(BRAND);
        if (brand !== null) {
          const brandMoves = motionsOf(brand);
          brandMoves.retarget();
          anims.push(
            brandMoves.play(
              brand.animate(SIDEBAR_BRAND_SHOW_KEYFRAMES, { duration: timing.duration, easing: "linear" }),
            ),
          );
        }
      }
    }

    // The margin equals the translate at every frame, which keeps the content's right edge on the window's.
    anims.push(
      contentMoves.play(
        element.animate(
          [
            { transform: `translateX(${contentStartX}px)`, marginRight: `${contentStartX}px` },
            { transform: "none", marginRight: "0px" },
          ],
          timing,
        ),
      ),
    );
    if (bar !== null && barMoves !== null && Math.abs(tabStartX) >= 0.5) {
      anims.push(
        barMoves.play(bar.animate([{ transform: `translateX(${tabStartX}px)` }, { transform: "none" }], timing)),
      );
    }

    contentMoves.whenDone(generation, anims, () => {
      sliding.current = false;
      if (shellEl !== null) delete shellEl.dataset["sidebarSliding"];
      setSidebarMoving(SLIDE_SOURCE, false);
    });
  }, [shown, wide, content, shell]);

  // The resting geometry a toggle slides from, read once on mount and then in a ResizeObserver's callback, which runs
  // once layout is done; reading it after every render forced a layout of the whole page (R3 C2). The content's and the
  // tab strip's left edges move only with the aside's width, the window's or the strip's own, and each of those resizes
  // an observed box. The callback comes after the commit that changed the boxes, so a toggle still slides from the
  // geometry before it.
  useLayoutEffect(() => {
    const rest = (): void => {
      if (sliding.current) return;
      const aside = document.querySelector<HTMLElement>(SIDEBAR);
      if (aside !== null) width.current = aside.getBoundingClientRect().width;
      const element = content.current;
      if (element === null) return;
      const bar = element.querySelector<HTMLElement>(TABBAR);
      const contentLeft = element.getBoundingClientRect().left;
      laid.current = { contentLeft, tabLeft: bar?.getBoundingClientRect().left ?? contentLeft };
    };
    rest();
    const observer = new ResizeObserver(rest);
    resting.current = observer;
    return () => {
      observer.disconnect();
      resting.current = null;
      watched.current = [];
    };
  }, [content]);

  // Watches the boxes the aside, the content and its tab strip are now; finding them reads no layout.
  useLayoutEffect(() => {
    const observer = resting.current;
    if (observer === null) return;
    const element = content.current;
    const boxes = [
      document.querySelector<HTMLElement>(SIDEBAR),
      element,
      element?.querySelector<HTMLElement>(TABBAR) ?? null,
    ];
    if (boxes.every((box, at) => box === watched.current[at])) return;
    observer.disconnect();
    for (const box of boxes) if (box !== null) observer.observe(box);
    watched.current = boxes;
  });
}
