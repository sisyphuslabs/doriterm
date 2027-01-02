import type { DspProps } from "../document.ts";
import { nonEmpty } from "../props.ts";
import { records, spansText } from "../spans.tsx";

type InputVariant = "well" | "field";

export function maskSecret(text: string): string {
  return "•".repeat(text.length);
}

export function clampOffset(value: unknown, text: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) return text.length;
  let at = Math.min(Math.max(Math.trunc(value), 0), text.length);
  if (at > 0 && at < text.length) {
    const before = text.charCodeAt(at - 1);
    const here = text.charCodeAt(at);
    if (before >= 0xd800 && before <= 0xdbff && here >= 0xdc00 && here <= 0xdfff) at -= 1;
  }
  return at;
}

function hasAddons(p: DspProps): boolean {
  return (
    nonEmpty(p["icon"]) !== undefined ||
    nonEmpty(p["keys"]) !== undefined ||
    (Array.isArray(p["keys"]) && p["keys"].length > 0) ||
    p["clear"] === true ||
    nonEmpty(p["prefix"]) !== undefined ||
    nonEmpty(p["suffix"]) !== undefined ||
    nonEmpty(p["unit"]) !== undefined ||
    p["stepper"] === true ||
    p["secret"] === true ||
    records(p["buttons"]).some((button) => nonEmpty(button["act"]) !== undefined)
  );
}

export function inputVariant(p: DspProps): InputVariant {
  const variant = p["variant"];
  if (variant === "well" || variant === "field") return variant;
  return hasAddons(p) ? "field" : "well";
}

export function inputAriaLabel(p: DspProps): string {
  const given = nonEmpty(p["aria"]);
  if (given !== undefined) return given;
  if (p["secret"] === true) return "Password";
  const placeholder = spansText(p["placeholder"]);
  return placeholder === "" ? "Search" : placeholder;
}
