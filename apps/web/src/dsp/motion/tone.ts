import type { CSSProperties } from "react";
import { isSpan, type Span } from "../spans.tsx";

export type CssStyle = CSSProperties & Partial<Record<`--${string}`, string>>;

export const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

export const nowMs = (): number => performance.now();

export const spanList = (value: unknown): readonly Span[] => (Array.isArray(value) ? value.filter(isSpan) : []);

export const TONE_CSS: Readonly<Record<string, string>> = {
  neutral: "var(--foreground)",
  accent: "var(--primary)",
  info: "var(--primary)",
  user: "var(--primary)",
  success: "var(--avatar-green)",
  warning: "var(--brand)",
  error: "var(--destructive)",
  pending: "var(--muted-foreground)",
  muted: "var(--muted-foreground)",
};
