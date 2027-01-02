import type { DspProps } from "../document.ts";
import { extentCss } from "../layout/sizes.ts";
import { spansText } from "../spans.tsx";

type FieldVariant = "stacked" | "row" | "grid";
type FieldTone = "error" | "warning";
export type NoteTone = FieldTone | "muted";

export interface FieldStatus {
  readonly tone: FieldTone | undefined;
  readonly note: { readonly tone: NoteTone; readonly value: unknown } | undefined;
}

const fieldValuePresent = (value: unknown): boolean =>
  value === true || (typeof value === "string" ? value !== "" : Array.isArray(value) && spansText(value) !== "");

export function fieldStatus(p: DspProps): FieldStatus {
  const error = p["error"];
  if (fieldValuePresent(error)) {
    return { tone: "error", note: error === true ? undefined : { tone: "error", value: error } };
  }
  const warning = p["warning"];
  if (fieldValuePresent(warning)) {
    return { tone: "warning", note: warning === true ? undefined : { tone: "warning", value: warning } };
  }
  const hint = p["hint"];
  const shown = typeof hint === "string" ? hint !== "" : Array.isArray(hint) && spansText(hint) !== "";
  return { tone: undefined, note: shown ? { tone: "muted", value: hint } : undefined };
}

export function fieldVariant(value: unknown): FieldVariant {
  return value === "row" || value === "grid" ? value : "stacked";
}

export function gridLabelWidth(value: unknown): string {
  return extentCss(value) ?? "calc(12 * var(--sf-cw, 8px))";
}
