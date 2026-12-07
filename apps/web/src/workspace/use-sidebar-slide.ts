import { MOTION, reducedMotion } from "@doriface/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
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

/**
 * Showing or hiding the sidebar on a wide screen slides it and the content beside it on desktop layout timing
 * (`MOTION.layout`), holding every terminal grid via `SIDEBAR_MOVE` so there is zero mid-slide vertical reflow or
 * scrollback thrash and each terminal refits once when settled (#3586). Under reduced motion both change at once.
 * The sidebar's first appearance (the workspace's first paint) and a tier change play nothing.
 */
export function useSidebarSlide(
  shown: boolean,
  wide: boolean,
  content: RefObject<HTMLElement | null>,
  shell: RefObject<HTMLElement | null>,
): void {
  const width = useRef(0);
  const tabLeft = useRef<number | null>(null);
  const last = useRef({ shown, wide });
  const generation = useRef(0);
  const activeAnims = useRef<Animation[]>([]);

  const cancelActive = (element: HTMLElement | null, shellEl: HTMLElement | null): void => {
    generation.current += 1;
    for (const anim of activeAnims.current) anim.cancel();
    activeAnims.current = [];
    if (element !== null) element.style.marginRight = "";
    if (shellEl !== null) delete shellEl.dataset["sidebarSliding"];
    setSidebarMoving(SLIDE_SOURCE, false);
  };

  useEffect(() => () => cancelActive(content.current, shell.current), [content, shell]);

  useLayoutEffect(() => {
    if (activeAnims.current.length > 0) return;
    const aside = document.querySelector<HTMLElement>(SIDEBAR);
    if (aside !== null) width.current = aside.getBoundingClientRect().width;
    const bar = content.current?.querySelector<HTMLElement>(TABBAR);
    if (bar != null) tabLeft.current = bar.getBoundingClientRect().left;
  });

  useLayoutEffect(() => {
    const before = last.current;
    last.current = { shown, wide };
    const element = content.current;
    const shellEl = shell.current;
    if (before.shown === shown) return;
    const previousTabLeft = tabLeft.current;
    if (activeAnims.current.length > 0) cancelActive(element, shellEl);
    if (!wide || !before.wide || element === null || reducedMotion()) return;
    if (!document.documentElement.hasAttribute("data-ready")) return;
    const travel = width.current;
    if (travel <= 0) return;

    const gen = ++generation.current;
    const timing = MOTION.layout;
    setSidebarMoving(SLIDE_SOURCE, true);
    if (shellEl !== null) shellEl.dataset["sidebarSliding"] = "true";

    const bar = element.querySelector<HTMLElement>(TABBAR);
    const barAfterLeft = bar?.getBoundingClientRect().left ?? null;
    const anims: Animation[] = [];
    const finish = (): void => {
      if (gen !== generation.current) return;
      activeAnims.current = [];
      element.style.marginRight = "";
      if (shellEl !== null) delete shellEl.dataset["sidebarSliding"];
      setSidebarMoving(SLIDE_SOURCE, false);
    };

    const compensateTabBar = (contentStartX: number): void => {
      if (bar === null || barAfterLeft === null || previousTabLeft === null) return;
      const offset = tabBarSlideOffset(previousTabLeft, barAfterLeft, contentStartX);
      if (Math.abs(offset) >= 0.5) {
        anims.push(bar.animate([{ transform: `translateX(${offset}px)` }, { transform: "none" }], timing));
      }
    };

    if (!shown) {
      const slide = element.animate([{ transform: `translateX(${travel}px)` }, { transform: "none" }], timing);
      anims.push(slide);
      compensateTabBar(travel);
      activeAnims.current = anims;
      slide.finished.then(finish, finish);
      return;
    }

    const aside = document.querySelector<HTMLElement>(SIDEBAR);
    element.style.marginRight = `-${travel}px`;
    const from = [{ transform: `translateX(-${travel}px)` }, { transform: "none" }];
    // It slides, so its arrival fade (base.css .motion-arrive) is skipped.
    for (const fade of aside?.getAnimations() ?? []) if (fade instanceof CSSTransition) fade.finish();
    if (aside !== null) anims.push(aside.animate(from, timing));
    const brand = aside?.querySelector<HTMLElement>(BRAND);
    if (brand != null) {
      anims.push(brand.animate(SIDEBAR_BRAND_SHOW_KEYFRAMES, { duration: timing.duration, easing: "linear" }));
    }
    const slide = element.animate(from, timing);
    anims.push(slide);
    compensateTabBar(-travel);
    activeAnims.current = anims;
    slide.finished.then(finish, finish);
  }, [shown, wide, content, shell]);
}
