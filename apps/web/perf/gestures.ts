import type { Locator, Page } from "@playwright/test";

const SCROLLER = "data-perf-scroller";

/**
 * Marks the element under `scope` that scrolls furthest along `axis`, before anything is recorded, so the gesture itself
 * does no lookup that would count against the app.
 */
export async function markScroller(scope: Locator, axis: "x" | "y"): Promise<void> {
  const found = await scope.evaluate(
    (root, { along, mark }) => {
      for (const old of document.querySelectorAll(`[${mark}]`)) old.removeAttribute(mark);
      let best: Element | null = null;
      let reach = 100;
      for (const element of [root, ...root.querySelectorAll("*")]) {
        const style = getComputedStyle(element);
        const overflow = along === "y" ? style.overflowY : style.overflowX;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        const range =
          along === "y" ? element.scrollHeight - element.clientHeight : element.scrollWidth - element.clientWidth;
        if (range > reach) [best, reach] = [element, range];
      }
      best?.setAttribute(mark, along);
      return best !== null;
    },
    { along: axis, mark: SCROLLER },
  );
  if (!found) throw new Error(`nothing under ${String(scope)} scrolls along ${axis}`);
}

/**
 * Flings the marked scroller `flings` times, alternating away and back: each fling travels `px` over `frames` animation
 * frames with a linearly decaying speed, the shape of a released flick. Scrolling from the page's own frames runs the
 * same on Chromium and WebKit and lands every scroll event the app listens to.
 */
export async function fling(page: Page, { px = 2400, frames = 40, flings = 4 } = {}): Promise<void> {
  await page.evaluate(
    async ({ distance, steps, times, mark }) => {
      const scroller = document.querySelector(`[${mark}]`);
      if (scroller === null) throw new Error("no marked scroller: call markScroller first");
      const vertical = scroller.getAttribute(mark) === "y";
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- evaluate sends this function as source, so its helpers live inside it
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let at = 0; at < times; at++) {
        const sign = at % 2 === 0 ? 1 : -1;
        for (let step = 0; step < steps; step++) {
          const delta = sign * ((2 * distance) / steps) * (1 - step / steps);
          if (vertical) scroller.scrollTop += delta;
          else scroller.scrollLeft += delta;
          // oxlint-disable-next-line no-await-in-loop -- one scroll step per frame, as a fling paints
          await frame();
        }
      }
    },
    { distance: px, steps: frames, times: flings, mark: SCROLLER },
  );
}
