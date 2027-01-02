import { ageMs, momentNow } from "./moment.ts";
import { pageHidden } from "./visibility-watch.ts";

export interface Booking {
  /** Asks now if it should have been asked by now. */
  readonly overdue: () => void;
  readonly cancel: () => void;
}

/**
 * Runs `ask` after `ms`, or at once when the page is hidden or gets hidden before: a browser holds a hidden page's timers
 * back, for a minute and more, and nobody looks at an echo there that the answer could get in the way of. It can hold back
 * those of a page in use as well, so an overdue `ask` runs with the next frame the page draws, or when `overdue` is called.
 */
export function soon(ask: () => void, ms: number): Booking {
  if (pageHidden()) {
    ask();
    return { overdue: () => undefined, cancel: () => undefined };
  }
  const from = momentNow();
  const page = globalThis.document as Document | undefined;
  let ran = false;
  const cancel = (): void => {
    ran = true;
    clearTimeout(timer);
    page?.removeEventListener("visibilitychange", now);
  };
  const now = (): void => {
    cancel();
    ask();
  };
  const timer = setTimeout(now, ms);
  page?.addEventListener("visibilitychange", now);
  const overdue = (): void => {
    if (!ran && ageMs(from) >= ms) now();
  };
  const drawn = (): void => {
    overdue();
    if (!ran) requestAnimationFrame(drawn);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(drawn);
  return { overdue, cancel };
}
