import { num } from "../props.ts";

export function pagerPageCount(pages: unknown, total: unknown, size: unknown): number {
  const given = num(pages);
  if (given !== undefined && given > 0) return Math.max(1, Math.floor(given));
  const count = num(total);
  const per = num(size);
  if (count !== undefined && per !== undefined && per > 0) {
    return Math.max(1, Math.ceil(Math.max(count, 0) / per));
  }
  return 1;
}

export function clampPage(page: unknown, pageCount: number): number {
  const count = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const value = num(page);
  if (value === undefined) return 1;
  const whole = Math.trunc(value);
  if (whole < 1) return 1;
  return Math.min(whole, count);
}

export type PageSlot = number | "gap";

export function pageWindow(page: number, pageCount: number): readonly PageSlot[] {
  const count = Math.max(1, Math.floor(pageCount));
  const current = clampPage(page, count);
  if (count <= 7) return Array.from({ length: count }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "gap", count];
  if (current >= count - 3) return [1, "gap", count - 4, count - 3, count - 2, count - 1, count];
  return [1, "gap", current - 1, current, current + 1, "gap", count];
}

export interface PagerRange {
  readonly start: number;
  readonly end: number;
}

export function pagerRange(
  page: number,
  pageCount: number,
  total: unknown,
  size: unknown,
  pages: unknown,
): PagerRange | undefined {
  const rawTotal = num(total);
  if (rawTotal === undefined) return undefined;
  const count = Math.max(0, Math.floor(rawTotal));
  if (count === 0) return { start: 0, end: 0 };
  const perSize = num(size);
  const perPages = num(pages);
  const per =
    perSize !== undefined && perSize > 0
      ? Math.max(1, Math.floor(perSize))
      : perPages !== undefined && perPages > 0
        ? Math.max(1, Math.ceil(count / Math.max(1, Math.floor(perPages))))
        : count;
  const current = clampPage(page, pageCount);
  const start = Math.min((current - 1) * per + 1, count);
  const end = Math.min(current * per, count);
  return { start, end };
}

export interface MoreState {
  readonly done: boolean;
  readonly offer: number | undefined;
  readonly left: number | undefined;
  readonly pagesLeft: number | undefined;
}

export function moreState(page: number, pageCount: number, total: unknown, size: unknown, pages: unknown): MoreState {
  const current = clampPage(page, pageCount);
  const rawTotal = num(total);
  const rawSize = num(size);
  const rawPages = num(pages);
  const pagesLeft = rawPages !== undefined && rawPages > 0 ? Math.max(0, Math.floor(rawPages) - current) : undefined;
  if (rawTotal !== undefined) {
    const count = Math.max(0, Math.floor(rawTotal));
    if (rawSize !== undefined && rawSize > 0) {
      const per = Math.max(1, Math.floor(rawSize));
      const left = Math.max(0, count - current * per);
      if (left === 0) return { done: true, offer: undefined, left: 0, pagesLeft };
      return { done: false, offer: Math.min(per, left), left, pagesLeft };
    }
    return { done: false, offer: undefined, left: undefined, pagesLeft };
  }
  if (pagesLeft !== undefined && pagesLeft === 0) {
    return { done: true, offer: undefined, left: undefined, pagesLeft };
  }
  const offer = rawSize !== undefined && rawSize > 0 ? Math.max(1, Math.floor(rawSize)) : undefined;
  return { done: false, offer, left: undefined, pagesLeft };
}

export const formatCount = (value: number): string => Math.round(value).toLocaleString("en-US");
