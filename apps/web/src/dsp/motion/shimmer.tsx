import { useEffect, useRef, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { firstTokenColor, spanClassNames, spansText, type Span } from "../spans.tsx";
import { object, str } from "../props.ts";
import { type CssStyle, spanList } from "./tone.ts";
import { useReducedMotion } from "./reduced-motion.ts";

const SHIMMER_GRADIENT =
  "linear-gradient(90deg, var(--sh-edge) calc(50% - 0.5 * var(--sh-w)), color-mix(in srgb, var(--sh-half) 29%, var(--sh-edge)) calc(50% - 0.375 * var(--sh-w)), var(--sh-half) calc(50% - 0.25 * var(--sh-w)), color-mix(in srgb, var(--sh-peak) 71%, var(--sh-half)) calc(50% - 0.125 * var(--sh-w)), var(--sh-peak) 50%, color-mix(in srgb, var(--sh-peak) 71%, var(--sh-half)) calc(50% + 0.125 * var(--sh-w)), var(--sh-half) calc(50% + 0.25 * var(--sh-w)), color-mix(in srgb, var(--sh-half) 29%, var(--sh-edge)) calc(50% + 0.375 * var(--sh-w)), var(--sh-edge) calc(50% + 0.5 * var(--sh-w)))";

function paletteStyle(value: unknown): CssStyle {
  const palette = object(value);
  const style: CssStyle = {};
  if (palette === undefined) return style;
  for (const [key, name] of [
    ["low", "--sh-lo"],
    ["mid", "--sh-mid"],
    ["high", "--sh-hi"],
  ] as const) {
    const raw = str(palette[key]);
    if (raw === undefined) continue;
    const color = firstTokenColor(raw);
    if (color !== undefined) style[name] = color;
  }
  return style;
}

export function Shimmer({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const reduced = useReducedMotion();
  const sweepRef = useRef<HTMLSpanElement | null>(null);
  const spans = Array.isArray(p["spans"]) ? spanList(p["spans"]) : undefined;
  const text = spans === undefined ? str(p["text"]) : undefined;
  const content: readonly Span[] = spans ?? (text === undefined ? [] : [{ t: text }]);
  const label = spansText(spans ?? text);
  const mode = p["mode"] === "kitt" ? "kitt" : "classic";
  const palette = paletteStyle(p["palette"]);
  const sweepStyle: CssStyle = {
    "--sh-lo": "var(--dim)",
    "--sh-mid": "var(--muted-foreground)",
    "--sh-hi": "var(--foreground)",
    ...palette,
    "--sh-edge": "var(--sh-lo)",
    "--sh-half": "var(--sh-mid)",
    "--sh-peak": "var(--sh-hi)",
    "--sh-w": "var(--sh-band, 5em)",
    "--sh-pad": mode === "kitt" ? "0em" : "var(--sh-w)",
    backgroundImage: SHIMMER_GRADIENT,
    backgroundSize: "calc(200% + 2 * var(--sh-pad)) 100%",
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
    WebkitTextFillColor: "transparent",
  };

  useEffect(() => {
    const sweep = sweepRef.current;
    if (sweep === null || reduced) return undefined;
    const animation = sweep.animate([{ backgroundPosition: "100% 0" }, { backgroundPosition: "0% 0" }], {
      duration: 2000,
      easing: "linear",
      iterations: Infinity,
      direction: mode === "kitt" ? "alternate" : "normal",
    });
    return () => {
      animation.cancel();
    };
  }, [reduced, mode]);

  const runs = content.map((span, index) => {
    const styles = typeof span.s === "string" ? span.s : undefined;
    return (
      <span key={index} className={spanClassNames(styles, reduced)}>
        {span.t}
      </span>
    );
  });

  return (
    <span className="whitespace-pre" title={str(p["title"])} aria-label={label === "" ? undefined : label}>
      {reduced ? (
        runs
      ) : (
        <span ref={sweepRef} style={sweepStyle}>
          {runs}
        </span>
      )}
    </span>
  );
}
