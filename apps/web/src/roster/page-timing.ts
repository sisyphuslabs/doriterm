/** When the roster reads again: on a timer, and as the page comes into view or goes away. A test passes its own. */
export interface PageTiming {
  readonly every: (run: () => void, ms: number) => () => void;
  readonly visible: () => boolean;
  readonly whenVisible: (run: () => void) => () => void;
  readonly whenAway: (run: (away: boolean) => void) => () => void;
}

export const browserTiming: PageTiming = {
  every: (run: () => void, ms: number): (() => void) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
  visible: (): boolean => typeof document === "undefined" || document.visibilityState === "visible",
  whenVisible: (run: () => void): (() => void) => {
    if (typeof document === "undefined") return () => undefined;
    const listener = (): void => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  /** A page put out of view may never run again (a phone), and one that reloads or closes may not be hidden first. */
  whenAway: (run: (away: boolean) => void): (() => void) => {
    if (typeof document === "undefined") return () => undefined;
    const follow = (): void => run(document.visibilityState === "hidden");
    const leave = (): void => run(true);
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("pageshow", follow);
    window.addEventListener("pagehide", leave);
    // A page restored in the background starts hidden, and one shown again while nobody listened is no longer away.
    follow();
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("pageshow", follow);
      window.removeEventListener("pagehide", leave);
    };
  },
};
