import type { CSSProperties } from "react";
import type { DspProps } from "../document.ts";
import { num, object } from "../props.ts";
import { extentCss } from "./sizes.ts";

export function commonStyle(p: DspProps): CSSProperties | undefined {
  const style: CSSProperties = {};
  if (p["hidden"] === true) style.display = "none";
  const grow = num(p["grow"]);
  if (grow !== undefined) style.flexGrow = grow;
  const shrink = num(p["shrink"]);
  if (shrink !== undefined) style.flexShrink = shrink;
  const basis = p["basis"];
  if (typeof basis === "number" && Number.isFinite(basis)) style.flexBasis = `${basis * 100}%`;
  else if (basis === "content") {
    style.flexBasis = "auto";
    style.flexShrink = 0;
  }
  const min = object(p["min"]);
  if (min !== undefined) {
    const w = extentCss(min["w"]);
    const h = extentCss(min["h"]);
    if (w !== undefined) style.minWidth = w;
    if (h !== undefined) style.minHeight = h;
  }
  const max = object(p["max"]);
  if (max !== undefined) {
    const w = extentCss(max["w"]);
    const h = extentCss(max["h"]);
    if (w !== undefined) style.maxWidth = w;
    if (h !== undefined) style.maxHeight = h;
  }
  return Object.keys(style).length === 0 ? undefined : style;
}

export function clips(p: DspProps): boolean {
  const max = object(p["max"]);
  return max !== undefined && extentCss(max["h"]) !== undefined;
}
