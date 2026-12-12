import type { PageSight } from "./poll-while-visible.ts";

/** Window events that mean the user returned to the window or network connectivity returned. */
export interface WakeWindow {
  addEventListener(type: "focus" | "online", listener: () => void): void;
  removeEventListener(type: "focus" | "online", listener: () => void): void;
}

/**
 * Page visibility and window wake signals as offline reconnect loops read them, matching `poll-while-visible.ts`.
 * Omitting either falls back to the running page's `document` and `window` (absent under a test runner or worker).
 */
export interface ReconnectSight {
  readonly page?: PageSight | undefined;
  readonly win?: WakeWindow | undefined;
}

export type ReconnectWakeTrigger = "visible" | "focus" | "online";

export interface VisibilityHandlers {
  readonly onHidden: () => void;
  readonly onResume: (trigger: ReconnectWakeTrigger) => void;
}

const resolvePage = (sight?: ReconnectSight): PageSight | undefined =>
  sight?.page ?? (typeof document === "undefined" ? undefined : document);

const resolveWindow = (sight?: ReconnectSight): WakeWindow | undefined =>
  sight?.win ?? (typeof window === "undefined" ? undefined : window);

/** Whether the page is currently hidden; false when there is no document (test runner / worker). */
export function pageHidden(sight?: ReconnectSight): boolean {
  const page = resolvePage(sight);
  return page !== undefined && page.visibilityState === "hidden";
}

/**
 * Watches page visibility and window wake events so offline reconnect loops pause while `visibilityState === "hidden"`
 * and resume immediately (0 ms) on `visibilitychange -> "visible"`, `window.focus`, or `window.online`.
 * Returns a cleanup that removes every listener.
 */
export function watchReconnectVisibility(handlers: VisibilityHandlers, sight?: ReconnectSight): () => void {
  const page = resolvePage(sight);
  const win = resolveWindow(sight);
  const onVisibility = (): void => {
    if (page === undefined) return;
    if (page.visibilityState === "hidden") handlers.onHidden();
    else handlers.onResume("visible");
  };
  const onFocus = (): void => handlers.onResume("focus");
  const onOnline = (): void => {
    if (!pageHidden(sight)) handlers.onResume("online");
  };
  page?.addEventListener("visibilitychange", onVisibility);
  win?.addEventListener("focus", onFocus);
  win?.addEventListener("online", onOnline);
  return () => {
    page?.removeEventListener("visibilitychange", onVisibility);
    win?.removeEventListener("focus", onFocus);
    win?.removeEventListener("online", onOnline);
  };
}
