import { MOTION, reducedMotion } from "@doriface/ui";
import { type RefObject, useLayoutEffect, useRef } from "react";

const SIDEBAR = 'aside[aria-label="Workspace"]';

/**
 * Showing or hiding the sidebar on a wide screen slides it and the content beside it together, as iPadOS does (#3032),
 * and the terminal is resized once, never on every frame. Shown: the sidebar slides in from the leading edge while the
 * content keeps its old width (a negative margin lets it run past the clipped trailing edge) and slides aside with it;
 * the content takes its new width when the slide ends. Hidden: the content takes the full width at once and slides over
 * from where it stood, while the sidebar's picture slides out (sidebar.tsx). Under reduced motion both change at once.
 * The sidebar's first appearance (the workspace's first paint) and a tier change play nothing.
 */
export function useSidebarSlide(shown: boolean, wide: boolean, content: RefObject<HTMLElement | null>): void {
  const width = useRef(0);
  const last = useRef({ shown, wide });
  useLayoutEffect(() => {
    const aside = document.querySelector<HTMLElement>(SIDEBAR);
    if (aside !== null) width.current = aside.getBoundingClientRect().width;
  });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { shown, wide };
    const element = content.current;
    if (before.shown === shown || !wide || !before.wide || element === null || reducedMotion()) return;
    if (!document.documentElement.hasAttribute("data-ready")) return;
    const travel = width.current;
    if (travel <= 0) return;
    if (!shown) {
      element.animate([{ transform: `translateX(${travel}px)` }, { transform: "none" }], MOTION.push);
      return;
    }
    const aside = document.querySelector<HTMLElement>(SIDEBAR);
    element.style.marginRight = `-${travel}px`;
    const from = [{ transform: `translateX(-${travel}px)` }, { transform: "none" }];
    // It slides, so its arrival fade (base.css .motion-arrive) is skipped.
    for (const fade of aside?.getAnimations() ?? []) if (fade instanceof CSSTransition) fade.finish();
    aside?.animate(from, MOTION.push);
    const slide = element.animate(from, MOTION.push);
    const resize = (): void => {
      element.style.marginRight = "";
    };
    slide.finished.then(resize, resize);
  }, [shown, wide, content]);
}
