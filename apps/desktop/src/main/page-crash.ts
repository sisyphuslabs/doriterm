/** A page that crashes again within this long is not reloaded by itself, so one that always crashes cannot loop. */
export const RELOAD_GAP_MS = 60_000;

/** The window's page, as far as bringing it back needs it. */
export interface CrashingPage {
  isCrashed(): boolean;
  reload(): void;
}

/**
 * Brings the window's page back after its process ended (a crash, or the system short of memory): the window would stay
 * empty, and showing it again would show it empty. Terminals live in herdr-core, so the page finds them as they were.
 * It is reloaded once by itself; after a second crash soon after, only when the person brings the window forward.
 */
export function pageRecovery(
  page: CrashingPage,
  now: () => number,
): { readonly crashed: () => void; readonly shown: () => void } {
  let reloadedAt = Number.NEGATIVE_INFINITY;
  return {
    crashed: () => {
      if (now() - reloadedAt < RELOAD_GAP_MS) return;
      reloadedAt = now();
      page.reload();
    },
    shown: () => {
      if (page.isCrashed()) page.reload();
    },
  };
}
