import { cn } from "@doriface/ui";
import type { CSSProperties, ReactNode } from "react";
import { type Json, num, object } from "../props.ts";
import type { CssStyle } from "./tone.ts";

type SkeletonVariant = "shimmer" | "pulse" | "wire";

type SkeletonShape = "text" | "avatar" | "rows" | "card" | "block";

export const skeletonVariant = (value: unknown): SkeletonVariant =>
  value === "pulse" ? "pulse" : value === "wire" ? "wire" : "shimmer";

export const skeletonShape = (value: unknown): SkeletonShape =>
  value === "avatar"
    ? "avatar"
    : value === "rows"
      ? "rows"
      : value === "card"
        ? "card"
        : value === "block"
          ? "block"
          : "text";

export function countOf(value: unknown, fallback: number, max: number): number {
  const count = num(value);
  if (count === undefined) return fallback;
  return Math.min(Math.max(Math.trunc(count), 1), max);
}

export function seededRng(id: string): () => number {
  let state = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i += 1) {
    state ^= id.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TONE_TINT_BG: Readonly<Record<string, string>> = {
  neutral: "bg-muted-foreground/20",
  muted: "bg-muted-foreground/20",
  pending: "bg-muted-foreground/20",
  accent: "bg-primary/20",
  info: "bg-primary/20",
  user: "bg-primary/20",
  success: "bg-affirmative/20",
  warning: "bg-brand/20",
  error: "bg-destructive/20",
};

export const TONE_TINT_BORDER: Readonly<Record<string, string>> = {
  neutral: "border-muted-foreground/60",
  muted: "border-muted-foreground/60",
  pending: "border-muted-foreground/60",
  accent: "border-primary/60",
  info: "border-primary/60",
  user: "border-primary/60",
  success: "border-affirmative/60",
  warning: "border-brand/60",
  error: "border-destructive/60",
};

const SKELETON_BAND =
  "linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--sk-mid) 29%, transparent) 12.5%, var(--sk-mid) 25%, color-mix(in srgb, var(--sk-hi) 71%, var(--sk-mid)) 37.5%, var(--sk-hi) 50%, color-mix(in srgb, var(--sk-hi) 71%, var(--sk-mid)) 62.5%, var(--sk-mid) 75%, color-mix(in srgb, var(--sk-mid) 29%, transparent) 87.5%, transparent 100%)";

export function sizeBound(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return `${value * 100}%`;
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value.trim());
  if (match === null) return undefined;
  const amount = Number(match[1]);
  const unit = match[2];
  if (!Number.isFinite(amount) || amount <= 0 || unit === undefined) return undefined;
  return unit === "ch" ? `${amount}ch` : `${amount * 18}px`;
}

export function boundsStyle(p: Json): CssStyle {
  const min = object(p["min"]);
  const max = object(p["max"]);
  const style: CssStyle = {};
  const minW = sizeBound(min?.["w"]);
  if (minW !== undefined) style.minWidth = minW;
  const minH = sizeBound(min?.["h"]);
  if (minH !== undefined) style.minHeight = minH;
  const maxW = sizeBound(max?.["w"]);
  if (maxW !== undefined) style.maxWidth = maxW;
  const maxH = sizeBound(max?.["h"]);
  if (maxH !== undefined) style.maxHeight = maxH;
  return style;
}

export function SkBlock({
  variant,
  fill,
  wire,
  className,
  style,
  band,
  solid,
}: {
  readonly variant: SkeletonVariant;
  readonly fill: string;
  readonly wire: string;
  readonly className: string;
  readonly style?: CSSProperties | undefined;
  readonly band: boolean;
  readonly solid?: boolean | undefined;
}): ReactNode {
  return (
    <i
      data-sk-shape=""
      className={cn(
        "relative block shrink-0 overflow-hidden",
        className,
        variant === "wire"
          ? cn("border bg-transparent", solid === true ? "border-solid" : "border-dashed", wire)
          : fill,
      )}
      style={style}
    >
      {band ? (
        <span
          data-sk-band=""
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: "calc(-1 * var(--sk-x, 0px) - var(--sk-band, 100%))",
            width: "var(--sk-run, 200%)",
            backgroundImage: SKELETON_BAND,
            backgroundSize: "var(--sk-band, 50%) 100%",
            backgroundRepeat: "no-repeat",
            pointerEvents: "none",
          }}
        />
      ) : null}
    </i>
  );
}
