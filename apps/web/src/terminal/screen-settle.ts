/**
 * How long the screen must stand still before the program hears of its new size. A soft keyboard that slides up fires a
 * step a frame, and a browser bar one each few pixels of a scroll, with no event at the end.
 */
export const SCREEN_SETTLE_MS = 150;

/**
 * Holds from the first `resize` of any of `screens` until SCREEN_SETTLE_MS pass without another, then releases once. Ten
 * sizes in a quarter of a second left pieces of an agent's old screen in the terminal's history: the agent still wrote for
 * a size that was gone (#5902). Returns the stop, which releases a hold that is on.
 */
export function holdWhileScreenMoves(
  screens: readonly EventTarget[],
  hold: () => void,
  release: () => void,
): () => void {
  let settle: ReturnType<typeof setTimeout> | undefined;
  const settled = (): void => {
    settle = undefined;
    release();
  };
  const moved = (): void => {
    if (settle === undefined) hold();
    clearTimeout(settle);
    settle = setTimeout(settled, SCREEN_SETTLE_MS);
  };
  for (const screen of screens) screen.addEventListener("resize", moved);
  return () => {
    for (const screen of screens) screen.removeEventListener("resize", moved);
    if (settle === undefined) return;
    clearTimeout(settle);
    settled();
  };
}
