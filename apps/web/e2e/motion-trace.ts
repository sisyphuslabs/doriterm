// A per-frame trace of a motion for the motion captures (capture-motion.e2e.ts): boxes, animations and frame gaps.
import type { Page } from "@playwright/test";

/** One frame of the trace: when, and each watched element's box and opacity. */
export interface Frame {
  readonly t: number;
  readonly boxes: Readonly<Record<string, readonly [number, number, number, number, number] | null>>;
}
export interface Trace {
  readonly frames: readonly Frame[];
  readonly motions: readonly { what: string; target: string; duration: number; easing: string; start: number }[];
}

/** Starts sampling every animation frame: the boxes of `watch` and every animation that runs anywhere. */
export const startTrace = (page: Page, watch: readonly string[]) =>
  page.evaluate((selectors) => {
    const frames: Frame[] = [];
    const seen = new Map<Animation, Trace["motions"][number]>();
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- page.evaluate sends this function as source, so its helpers live inside it
    const describe = (element: Element | null): string =>
      element === null
        ? "?"
        : (element.getAttribute("data-slot") ??
            element.getAttribute("aria-label") ??
            [...element.attributes].find((a) => a.name.startsWith("data-"))?.name ??
            element.tagName.toLowerCase()) +
          "." +
          String(element.getAttribute("class") ?? "").slice(0, 60);
    const t0 = performance.now();
    const tick = (): void => {
      const boxes: Record<string, [number, number, number, number, number] | null> = {};
      for (const selector of selectors) {
        const element = document.querySelector(selector);
        if (element === null) boxes[selector] = null;
        else {
          const r = element.getBoundingClientRect();
          boxes[selector] = [r.x, r.y, r.width, r.height, Number(getComputedStyle(element).opacity)];
        }
      }
      frames.push({ t: performance.now() - t0, boxes });
      for (const animation of document.getAnimations()) {
        if (seen.has(animation)) continue;
        const effect = animation.effect as KeyframeEffect | null;
        const timing = effect?.getComputedTiming();
        seen.set(animation, {
          what:
            animation instanceof CSSTransition
              ? animation.transitionProperty
              : animation instanceof CSSAnimation
                ? `@${animation.animationName}`
                : Object.keys(effect?.getKeyframes()[0] ?? {})
                    .filter((p) => !["offset", "easing", "composite", "computedOffset"].includes(p))
                    .join(","),
          target: describe(effect?.target ?? null),
          duration: Number(timing?.duration ?? 0),
          easing: String(effect?.getTiming().easing ?? ""),
          start: performance.now() - t0,
        });
      }
      Reflect.set(window, "__trace", { frames, motions: [...seen.values()] });
      if (Reflect.get(window, "__tracing") === true) requestAnimationFrame(tick);
    };
    Reflect.set(window, "__tracing", true);
    requestAnimationFrame(tick);
  }, watch);

export const stopTrace = async (page: Page): Promise<Trace> => {
  // Long enough for the slowest motion (320 ms) and its settle.
  await page.waitForTimeout(700);
  return page.evaluate(() => {
    Reflect.set(window, "__tracing", false);
    return Reflect.get(window, "__trace") as Trace;
  });
};

/** What the trace says: the animations seen, the worst frame gap, and frames where a watched box jumped. */
export const summarize = (trace: Trace, watch: readonly string[]) => {
  const gaps = trace.frames.slice(1).map((frame, i) => frame.t - (trace.frames[i]?.t ?? 0));
  const jumps = watch.map((selector) => {
    const series = trace.frames.map((frame) => frame.boxes[selector] ?? null);
    const steps = series.slice(1).map((box, i) => {
      const prev = series[i];
      if (box === null || prev === null || prev === undefined) return 0;
      return Math.max(Math.abs(box[0] - prev[0]), Math.abs(box[1] - prev[1]), Math.abs(box[3] - prev[3]));
    });
    const moving = steps.map((step, i) => ({ step, i })).filter(({ step }) => step > 0.5);
    const first = moving[0];
    const second = moving[1];
    return {
      selector,
      frames: moving.length,
      maxStep: Math.max(0, ...steps),
      // Frame-1 step over frame-2 step: above ~1.3 the move pops (motion-design skill).
      launchRatio: first && second && second.step > 0 ? first.step / second.step : null,
      appearedAt: series.findIndex((box) => box !== null),
    };
  });
  return {
    frames: trace.frames.length,
    maxFrameGap: Math.max(0, ...gaps),
    longFrames: gaps.filter((gap) => gap > 25).length,
    motions: trace.motions,
    jumps,
  };
};
