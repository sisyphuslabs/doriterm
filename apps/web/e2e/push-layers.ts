import type { Page } from "@playwright/test";

// What the phone push specs watch (#3090): the screen stack's layers (push-stack.tsx), and every deep copy of the page.

/** A layer of the phone's screen stack that is not the screen in view: covered by a push, leaving, or under a swipe. */
export const AWAY = '[data-push-layer]:not([data-push-layer="current"])';

/**
 * Counts every copy the page makes of a subtree of more than a few elements, from page load on: a screen copied for a
 * push or Back made one per screen; reading `window.__deepCopies` gives the count.
 */
export async function countDeepCopies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const copy = Node.prototype.cloneNode;
    Reflect.set(window, "__deepCopies", 0);
    Node.prototype.cloneNode = function (this: Node, deep?: boolean): Node {
      if (deep === true && this instanceof Element && this.querySelectorAll("*").length > 20)
        Reflect.set(window, "__deepCopies", Number(Reflect.get(window, "__deepCopies")) + 1);
      return copy.call(this, deep);
    };
  });
}

/**
 * The frames of `lefts` (a screen's left edge on each animation frame, in order) where a screen sliding to the right is
 * drawn further left than the last frame it was measured on, as `from -> to`: a jump back that no motion of it plays.
 * A frame where it is not on the page (NaN) is skipped, so a jump across it is still reported.
 */
export const leftward = (lefts: readonly number[]): string[] => {
  const measured = lefts.filter((left) => !Number.isNaN(left));
  return measured.flatMap((left, at) => {
    const before = measured[at - 1];
    return before !== undefined && left < before - 0.5 ? [`${before} -> ${left}`] : [];
  });
};

export const deepCopies = (page: Page): Promise<number> =>
  page.evaluate(() => Number(Reflect.get(window, "__deepCopies")));

/**
 * The first layer that takes `role`, from now on, read a frame after it took it: whether it is out of reach (hidden from
 * assistive tech, a cover over all of it takes the pointer, and focus put on a control in it does not stay), how long its own
 * slide and its shade run (0 for none), and how many terminals it holds (a real screen holds the real one).
 */
export async function layerTaking(
  page: Page,
  role: "under" | "leaving" | "peek",
): Promise<
  () => Promise<{
    readonly outOfReach: boolean;
    readonly slide: number;
    readonly shade: number;
    readonly terminals: number;
  }>
> {
  const watch = await page.evaluateHandle((sought) => {
    const seen = new Promise<{ outOfReach: boolean; slide: number; shade: number; terminals: number }>((resolve) => {
      const check = (layer: Element): boolean => {
        if (!(layer instanceof HTMLElement) || layer.dataset["pushLayer"] !== sought) return false;
        requestAnimationFrame(() => {
          const [slide] = layer.getAnimations();
          const [shade] = layer.querySelector(":scope > [data-shade]")?.getAnimations() ?? [];
          resolve({
            outOfReach: ((): boolean => {
              const box = layer.getBoundingClientRect();
              const cover = layer.querySelector(":scope > [data-layer-cover]")?.getBoundingClientRect();
              const control = layer.querySelector<HTMLElement>("button, a[href], input, textarea, [tabindex]");
              control?.focus();
              return (
                layer.getAttribute("aria-hidden") === "true" &&
                cover !== undefined &&
                cover.width === box.width &&
                cover.height === box.height &&
                control !== null &&
                !layer.contains(document.activeElement)
              );
            })(),
            slide: Number(slide?.effect?.getComputedTiming().duration ?? 0),
            shade: Number(shade?.effect?.getComputedTiming().duration ?? 0),
            terminals: layer.querySelectorAll("[data-terminal]").length,
          });
        });
        return true;
      };
      new MutationObserver((records, observer) => {
        for (const record of records) {
          const found = [record.target, ...record.addedNodes].some((node) => node instanceof Element && check(node));
          if (found) return observer.disconnect();
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-push-layer"],
      });
    });
    return { seen };
  }, role);
  return () => watch.evaluate((armed) => armed.seen);
}
