import type { WTerm } from "@wterm/react";

/** The line at the top of a reader's view, kept as the terminal's own position: it follows that line through a reflow. */
export interface ReaderPlace {
  /** Where the view scrolls to have that line at its top again; null once the line has left the history. */
  readonly top: () => number | null;
  readonly dispose: () => void;
}

const rowHeightOf = (element: HTMLElement): number =>
  element.querySelector(".term-row")?.getBoundingClientRect().height ?? 0;

/** The reader's place as drawn now, or null where it cannot be followed. */
export function readerPlaceOf({ element, bridge }: Pick<WTerm, "element" | "bridge">): ReaderPlace | null {
  const height = rowHeightOf(element);
  if (height === 0) return null;
  const padding = Number.parseFloat(getComputedStyle(element).paddingTop) || 0;
  // Below zero for a reader in the padding above the first line: they are put back there.
  const rows = (element.scrollTop - padding) / height;
  const row = Math.max(0, Math.floor(rows));
  const pin = bridge?.trackPosition?.({ row, col: 0 }) ?? null;
  if (pin === null) return null;
  return {
    top: () => {
      const now = pin.resolve();
      // A view at another width can draw its rows at another scale.
      return now === null ? null : padding + (now.row + rows - row) * (rowHeightOf(element) || height);
    },
    dispose: () => pin.dispose(),
  };
}
