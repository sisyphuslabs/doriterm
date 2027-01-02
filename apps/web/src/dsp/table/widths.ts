export const CHAR_PX = 8;

export const CELL_PAD_PX = 28;

export const GROW_FLOOR_CHARS = 24;

export const columnPriority = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export const columnGrow = (value: unknown): number => {
  const grow = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return grow > 0 ? grow : 0;
};

export const naturalWidth = (chars: number): number => chars * CHAR_PX + CELL_PAD_PX;

export const columnMaxChars = (widthPx: number): number =>
  Math.max(0, Math.floor((widthPx - CELL_PAD_PX) / CHAR_PX + 0.01));

export function neededWidth(natural: number, grow: number, floor: number): number {
  return grow > 0 ? Math.min(natural, floor) : natural;
}

export function visibleColumns(widths: readonly number[], priorities: readonly number[], available: number): boolean[] {
  const shown = widths.map(() => true);
  let total = widths.reduce((sum, width) => sum + width, 0);
  const order = widths
    .map((_, index) => index)
    .toSorted((a, b) => {
      const pa = priorities[a] ?? 0;
      const pb = priorities[b] ?? 0;
      const compare = pa < pb ? -1 : pa > pb ? 1 : 0;
      return compare === 0 ? b - a : compare;
    });
  let left = widths.length;
  for (const index of order) {
    if (total <= available + 0.01 || left <= 1) break;
    shown[index] = false;
    total -= widths[index] ?? 0;
    left -= 1;
  }
  return shown;
}

export function trackWidths(
  natural: readonly number[],
  grow: readonly number[],
  available: number,
  floor: number,
): number[] {
  const sum = natural.reduce((total, width) => total + width, 0);
  const spare = available - sum;
  const weight = grow.reduce((total, share) => total + share, 0);
  if (spare < 0 && sum > 0) {
    const room = natural.map((width, index) => ((grow[index] ?? 0) > 0 ? Math.max(width - floor, 0) : 0));
    const elastic = room.reduce((total, width) => total + width, 0);
    const taken = Math.min(-spare, elastic);
    const widths = natural.map((width, index) =>
      elastic > 0 ? width - (taken * (room[index] ?? 0)) / elastic : width,
    );
    const rest = -spare - taken;
    const left = widths.reduce((total, width) => total + width, 0);
    return widths.map((width) => (rest > 0 && left > 0 ? Math.max(width - (rest * width) / left, 0) : width));
  }
  return natural.map((width, index) =>
    spare > 0 && weight > 0 ? width + (spare * (grow[index] ?? 0)) / weight : width,
  );
}
