/** The page as a poll reads it: whether it can be seen, and a call when that changes. */
export interface PageSight {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/** Runs `run` every `ms`; returns how to stop. */
export type Every = (run: () => void, ms: number) => () => void;

const every: Every = (run, ms) => {
  const timer = setInterval(run, ms);
  return () => clearInterval(timer);
};

/**
 * Runs `run` now and every `ms` while the page can be seen, and not at all while it is hidden (#3459 S4, B15): a hidden
 * page asked its machines again and again for screens and rows nobody saw. Coming back runs it at once, so what it reads
 * is current the moment the page shows. Returns how to stop.
 */
export function pollWhileVisible(
  run: () => void,
  ms: number,
  page: PageSight = document,
  clock: Every = every,
): () => void {
  let stop: (() => void) | null = null;
  const follow = (): void => {
    stop?.();
    stop = null;
    if (page.visibilityState === "hidden") return;
    run();
    stop = clock(run, ms);
  };
  follow();
  page.addEventListener("visibilitychange", follow);
  return () => {
    stop?.();
    page.removeEventListener("visibilitychange", follow);
  };
}
