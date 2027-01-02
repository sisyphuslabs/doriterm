import { records } from "../spans.tsx";
import { type Json, num, str } from "../props.ts";
import { type CssStyle, clamp01 } from "./tone.ts";

type MeterStyle = "bar" | "ring" | "blocks" | "wave";

export type MeterSize = "sm" | "md" | "lg";

export interface MeterPart {
  readonly value: number;
  readonly token: string;
  readonly label: string;
  readonly hatch: boolean;
  readonly gap: boolean;
}

/** A part and where it begins, from 0 to 1. */
export interface PlacedPart {
  readonly part: MeterPart;
  readonly start: number;
}

export interface MeterMark {
  readonly at: number;
  readonly tone: string;
  readonly title: string;
  readonly icon: string | undefined;
  readonly act: string | undefined;
}

export const meterStyle = (value: unknown): MeterStyle =>
  value === "ring" ? "ring" : value === "blocks" ? "blocks" : value === "wave" ? "wave" : "bar";

export const meterSize = (value: unknown): MeterSize => (value === "md" ? "md" : value === "lg" ? "lg" : "sm");

export function meterSteps(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 20) return undefined;
  return value;
}

export function clampParts(raw: readonly Json[]): readonly MeterPart[] {
  let left = 1;
  return raw.map((record) => {
    const amount = Math.min(clamp01(num(record["value"]) ?? 0), left);
    left -= amount;
    const token = str(record["token"]) ?? "";
    return {
      value: amount,
      token,
      label: str(record["label"]) ?? "",
      hatch: record["hatch"] === true,
      gap: token === "track",
    };
  });
}

export function parseMarks(value: unknown): readonly MeterMark[] {
  return records(value).flatMap((record) => {
    const at = num(record["at"]);
    if (at === undefined) return [];
    return [
      {
        at: clamp01(at),
        tone: str(record["tone"]) ?? "",
        title: str(record["title"]) ?? "",
        icon: str(record["icon"]),
        act: str(record["act"]),
      },
    ];
  });
}

export const meterTip = (parts: readonly MeterPart[]): string =>
  parts
    .filter((part) => part.label !== "")
    .map((part) => `${part.label} ${Math.round(part.value * 100)}%`)
    .join(" · ");

export function blockCounts(parts: readonly MeterPart[], cells: number): number[] {
  const want = Math.round(clamp01(parts.reduce((sum, part) => sum + part.value, 0)) * cells);
  const counts = parts.map((part) => Math.floor(part.value * cells));
  const fractions = parts.map((part) => part.value * cells - Math.floor(part.value * cells));
  const order = parts.map((_, index) => index).toSorted((a, b) => (fractions[b] ?? 0) - (fractions[a] ?? 0));
  let have = counts.reduce((sum, count) => sum + count, 0);
  let turn = 0;
  while (have < want && order.length > 0) {
    const index = order[turn % order.length];
    if (index === undefined) break;
    counts[index] = (counts[index] ?? 0) + 1;
    have += 1;
    turn += 1;
  }
  return counts;
}

export function ringMark(at: number): {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
} {
  const angle = ((at * 360 - 90) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x1: 8 + 4.3 * cos,
    y1: 8 + 4.3 * sin,
    x2: 8 + 8.1 * cos,
    y2: 8 + 8.1 * sin,
  };
}

export function gapMask(marks: readonly MeterMark[], from: number, span: number): string | undefined {
  if (span <= 0) return undefined;
  const centers = marks
    .filter((mark) => mark.icon !== undefined)
    .map((mark) => ((mark.at - from) / span) * 100)
    .toSorted((a, b) => a - b);
  if (centers.length === 0) return undefined;
  const gap = "var(--sf-mt-gap, 14px)";
  const stops: string[] = [];
  for (const center of centers) {
    const lo = `calc(${center}% - ${gap} / 2)`;
    const hi = `calc(${center}% + ${gap} / 2)`;
    stops.push(`#000 ${lo}`, `transparent ${lo}`, `transparent ${hi}`, `#000 ${hi}`);
  }
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

export const maskStyle = (mask: string | undefined): CssStyle | undefined =>
  mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask };

export const HATCH = "repeating-linear-gradient(135deg, rgb(255 255 255 / 45%) 0 1.5px, transparent 1.5px 4px)";
