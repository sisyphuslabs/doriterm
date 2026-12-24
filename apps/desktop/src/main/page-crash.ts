import type { StartTimer } from "./updater.ts";

/** A page that crashes again within this long after a reload waits until it is over, so one that always crashes cannot loop. */
export const RELOAD_GAP_MS = 60_000;

/** The window's page, as far as bringing it back needs it. */
export interface CrashingPage {
  isCrashed(): boolean;
  reload(): void;
}

/**
 * Brings the window's page back after its process ended (a crash, or the system short of memory): the window would stay
 * empty, and showing it again would show it empty. Terminals live in herdr-core, so the page finds them as they were.
 * After a second crash soon after, it comes back when RELOAD_GAP_MS is over, or before that when the person opens the app
 * again. A click cannot bring it back: without a page, a window that has the focus tells the app nothing of it.
 */
export function pageRecovery(
  page: CrashingPage,
  now: () => number,
  timer: StartTimer,
): { readonly crashed: () => void; readonly shown: () => void; readonly closed: () => void } {
  let reloadedAt = Number.NEGATIVE_INFINITY;
  let cancel: (() => void) | undefined;
  const closed = (): void => {
    cancel?.();
    cancel = undefined;
  };
  const load = (): void => {
    closed();
    reloadedAt = now();
    page.reload();
  };
  const shown = (): void => {
    if (page.isCrashed()) load();
  };
  return {
    crashed: () => {
      const wait = reloadedAt + RELOAD_GAP_MS - now();
      if (wait <= 0) return load();
      closed();
      cancel = timer(shown, wait);
    },
    shown,
    closed,
  };
}
