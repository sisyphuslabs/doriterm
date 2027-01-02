export type SplitDir = "row" | "col";

export type SplitVariant = "hairline" | "gutter" | "tiles";

export type ScrollVariant = "bar" | "fade";

export type EmptyVariant = "center" | "inline" | "drop";

export function extentCss(value: unknown): string | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? `${value * 100}%` : undefined;
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value);
  if (match === null) return undefined;
  const amount = match[1];
  return match[2] === "ch" ? `calc(${amount} * var(--sf-cw, 8px))` : `calc(${amount} * var(--sf-lh, 17px))`;
}

export function normalizeSizes(sizes: unknown, count: number): number[] {
  if (count <= 0) return [];
  const raw: readonly unknown[] = Array.isArray(sizes) ? sizes : [];
  const known = Array.from({ length: count }, (_, index) => {
    const value = raw[index];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
  });
  let sum = 0;
  let valid = 0;
  for (const value of known) {
    if (value === undefined) continue;
    sum += value;
    valid += 1;
  }
  const fill = valid === 0 ? 1 : valid === count ? 0 : 1 - sum > 0 ? (1 - sum) / (count - valid) : sum / valid;
  const values = known.map((value) => value ?? fill);
  const total = values.reduce((acc, value) => acc + value, 0);
  return values.map((value) => value / total);
}

export function roundShares(shares: readonly number[]): number[] {
  const rounded = shares.map((share) => Math.round(share * 10000) / 10000);
  const total = rounded.reduce((sum, share) => sum + share, 0);
  const diff = Math.round((1 - total) * 10000) / 10000;
  if (rounded.length === 0 || diff === 0) return rounded;
  return [...rounded.slice(0, -1), Math.round(((rounded.at(-1) ?? 0) + diff) * 10000) / 10000];
}

export function clampShares(shares: readonly number[], mins: readonly number[]): number[] {
  const count = shares.length;
  if (count === 0) return [];
  const floor = shares.map((_, index) => Math.min(Math.max(mins[index] ?? 0, 0), 1));
  const floorSum = floor.reduce((sum, value) => sum + value, 0);
  if (floorSum >= 1) return floor.map((value) => (floorSum === 0 ? 1 / count : value / floorSum));
  const fixed = shares.map(() => false);
  /** What the shares at their floor leave, and the shares that still divide it. */
  const left = (): { readonly room: number; readonly freeSum: number; readonly freeCount: number } => {
    let fixedSum = 0;
    let freeSum = 0;
    let freeCount = 0;
    for (let index = 0; index < count; index += 1) {
      if (fixed[index] === true) fixedSum += floor[index] ?? 0;
      else {
        freeSum += shares[index] ?? 0;
        freeCount += 1;
      }
    }
    return { room: 1 - fixedSum, freeSum, freeCount };
  };
  for (let pass = 0; pass < count; pass += 1) {
    const { room, freeSum, freeCount } = left();
    let changed = false;
    for (let index = 0; index < count; index += 1) {
      if (fixed[index] === true) continue;
      const target = freeSum > 0 ? (room * (shares[index] ?? 0)) / freeSum : room / freeCount;
      if (target < (floor[index] ?? 0)) {
        fixed[index] = true;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const { room, freeSum, freeCount } = left();
  if (freeCount === 0) {
    return floor.map((value, index) => (index === count - 1 ? value + room : value));
  }
  return shares.map((share, index) => {
    if (fixed[index] === true) return floor[index] ?? 0;
    return freeSum > 0 ? (room * share) / freeSum : room / freeCount;
  });
}

export function dragShares(origin: readonly number[], at: number, delta: number, mins: readonly number[]): number[] {
  const next = [...origin];
  const first = origin[at];
  const second = origin[at + 1];
  if (first === undefined || second === undefined) return next;
  const total = first + second;
  const low = Math.min(Math.max(mins[at] ?? 0, 0), total);
  const high = Math.max(total - Math.min(Math.max(mins[at + 1] ?? 0, 0), total), low);
  const value = Math.min(Math.max(first + delta, low), high);
  next[at] = value;
  next[at + 1] = total - value;
  return next;
}

export function paneMinFractions(
  min: unknown,
  count: number,
  span: number,
  cellWidth: number,
  lineHeight: number,
): number[] {
  return Array.from({ length: count }, (_, index) => {
    const value = Array.isArray(min) ? min[index] : min;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.min(value, 1) : 0;
    if (typeof value !== "string" || span <= 0) return 0;
    const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value);
    if (match === null) return 0;
    const amount = Number(match[1]);
    const px = match[2] === "ch" ? amount * cellWidth : amount * lineHeight;
    return Math.min(Math.max(px / span, 0), 1);
  });
}

export interface Noun {
  readonly one: string;
  readonly many: string;
}

export function nounOf(value: unknown): Noun | undefined {
  if (typeof value === "string" && value !== "") return { one: value, many: `${value}s` };
  if (!Array.isArray(value)) return undefined;
  const words = value.filter((word): word is string => typeof word === "string" && word !== "");
  const one = words[0];
  if (one === undefined) return undefined;
  return { one, many: words[1] ?? `${one}s` };
}

export function nounLabel(count: number, kind: "more" | "new", noun: Noun | undefined): string {
  const base = `${count} ${kind}`;
  if (noun === undefined) return base;
  return `${base} ${count === 1 ? noun.one : noun.many}`;
}

export const sameShares = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((value, index) => Math.abs(value - (b[index] ?? 0)) < 0.00005);
