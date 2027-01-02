import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { object, str } from "../props.ts";
import { type CssStyle, TONE_CSS } from "./tone.ts";
import { useReducedMotion } from "./reduced-motion.ts";
import {
  skeletonVariant,
  skeletonShape,
  countOf,
  seededRng,
  TONE_TINT_BG,
  TONE_TINT_BORDER,
  sizeBound,
  boundsStyle,
  SkBlock,
} from "./skeleton-shapes.tsx";

export function Skeleton({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const variant = skeletonVariant(p["variant"]);
  const shape = skeletonShape(p["shape"]);
  const lines = countOf(p["lines"], 3, 24);
  const rows = countOf(p["rows"], 4, 50);
  const tiles = countOf(p["tiles"], 3, 8);
  const reduced = useReducedMotion();
  const innerRef = useRef<HTMLDivElement | null>(null);
  const rawTone = str(p["tone"]);
  const tone = rawTone !== undefined && TONE_CSS[rawTone] !== undefined ? rawTone : undefined;
  const toneCss = tone === undefined ? undefined : TONE_CSS[tone];
  const fill = (tone === undefined ? undefined : TONE_TINT_BG[tone]) ?? "bg-muted-foreground/20";
  const wire = (tone === undefined ? undefined : TONE_TINT_BORDER[tone]) ?? "border-muted-foreground/60";
  const band = variant === "shimmer" && !reduced;
  const bounds = boundsStyle(p);
  const hasMaxHeight = sizeBound(object(p["max"])?.["h"]) !== undefined;
  const style: CssStyle = {
    ...bounds,
    ...(toneCss === undefined
      ? {
          "--sk-mid": "color-mix(in srgb, var(--foreground) 12%, transparent)",
          "--sk-hi": "color-mix(in srgb, var(--foreground) 22%, transparent)",
        }
      : {
          "--sk-mid": `color-mix(in srgb, ${toneCss} 18%, transparent)`,
          "--sk-hi": `color-mix(in srgb, ${toneCss} 30%, transparent)`,
        }),
  };
  const rng = seededRng(node.id);

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (inner === null || !band) return undefined;
    const fit = (): void => {
      const box = inner.getBoundingClientRect();
      if (box.width <= 0) return;
      const bandWidth = Math.min(Math.max(box.width * 0.35, 96), 260);
      inner.style.setProperty("--sk-run", `${Math.round(box.width + bandWidth)}px`);
      inner.style.setProperty("--sk-band", `${Math.round(bandWidth)}px`);
      for (const item of inner.querySelectorAll<HTMLElement>("[data-sk-shape]")) {
        const offset = item.getBoundingClientRect().left - box.left;
        item.style.setProperty("--sk-x", `${Math.round(offset)}px`);
      }
    };
    fit();
    const bands = [...inner.querySelectorAll<HTMLElement>("[data-sk-band]")];
    const animations = bands.map((el) =>
      el.animate([{ transform: "translateX(0)" }, { transform: "translateX(100%)" }], {
        duration: 2000,
        easing: "linear",
        iterations: Infinity,
      }),
    );
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(fit);
      observer.observe(inner);
    }
    return () => {
      for (const animation of animations) animation.cancel();
      observer?.disconnect();
    };
  }, [band, variant, shape, lines, rows, tiles, node.id]);

  let body: ReactNode;
  if (shape === "avatar") {
    const nameWidth = 85 + rng() * 15;
    const metaWidth = 50 + rng() * 20;
    body = (
      <>
        <SkBlock variant={variant} fill={fill} wire={wire} className="size-8 rounded-full" band={band} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-4 items-center">
            <SkBlock
              variant={variant}
              fill={fill}
              wire={wire}
              className="h-2.5 max-w-[260px] rounded-full"
              style={{ width: `${nameWidth.toFixed(1)}%` }}
              band={band}
            />
          </div>
          <div className="flex h-4 items-center">
            <SkBlock
              variant={variant}
              fill={fill}
              wire={wire}
              className="h-2 max-w-[170px] rounded-full"
              style={{ width: `${metaWidth.toFixed(1)}%` }}
              band={band}
            />
          </div>
        </div>
      </>
    );
  } else if (shape === "rows") {
    body = Array.from({ length: rows }, (_, index) => {
      const barWidth = 30 + rng() * 40;
      const endWidth = 28 + Math.round(rng() * 24);
      return (
        <div
          key={index}
          className={cn(
            "flex h-7 items-center gap-2.5 px-1",
            variant !== "wire" && "border-b border-border/60 last:border-b-0",
          )}
        >
          <SkBlock variant={variant} fill={fill} wire={wire} className="size-2 rounded-full" band={band} solid />
          <div className="flex min-w-0 max-w-[420px] flex-1 items-center">
            <SkBlock
              variant={variant}
              fill={fill}
              wire={wire}
              className="h-[9px] rounded-full"
              style={{ width: `${barWidth.toFixed(1)}%` }}
              band={band}
            />
          </div>
          <SkBlock
            variant={variant}
            fill={fill}
            wire={wire}
            className="ml-auto h-2 rounded-full"
            style={{ width: `${endWidth}px` }}
            band={band}
          />
        </div>
      );
    });
  } else if (shape === "card") {
    body = Array.from({ length: tiles }, (_, index) => {
      const labelWidth = 35 + rng() * 20;
      const valueWidth = 55 + rng() * 25;
      const subWidth = 45 + rng() * 25;
      return (
        <div
          key={index}
          className={cn(
            "flex min-w-[120px] max-w-[280px] flex-1 flex-col gap-[9px] rounded-lg border p-[11px_13px]",
            variant === "wire" ? cn("border-dashed bg-transparent", wire) : "border-border",
          )}
        >
          <SkBlock
            variant={variant}
            fill={fill}
            wire={wire}
            className="h-[7px] rounded-full"
            style={{ width: `${labelWidth.toFixed(1)}%` }}
            band={band}
          />
          <SkBlock
            variant={variant}
            fill={fill}
            wire={wire}
            className="h-4 rounded-md"
            style={{ width: `${valueWidth.toFixed(1)}%` }}
            band={band}
          />
          <SkBlock
            variant={variant}
            fill={fill}
            wire={wire}
            className="h-[7px] rounded-full"
            style={{ width: `${subWidth.toFixed(1)}%` }}
            band={band}
          />
        </div>
      );
    });
  } else if (shape === "block") {
    body = (
      <SkBlock
        variant={variant}
        fill={fill}
        wire={wire}
        className="w-full grow shrink basis-[72px] rounded-lg"
        band={band}
      />
    );
  } else {
    body = Array.from({ length: lines }, (_, index) => {
      const width = index === lines - 1 ? 40 + rng() * 25 : 85 + rng() * 15;
      return (
        <div key={index} className="flex h-[18px] items-center">
          <SkBlock
            variant={variant}
            fill={fill}
            wire={wire}
            className="h-[9px] rounded-full"
            style={{ width: `${width.toFixed(1)}%` }}
            band={band}
          />
        </div>
      );
    });
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={str(p["aria"]) ?? "Loading"}
      title={str(p["title"])}
      className={cn("flex min-w-0 flex-col", hasMaxHeight && "overflow-hidden")}
      style={style}
    >
      <div
        ref={innerRef}
        aria-hidden="true"
        className={cn(
          "flex min-w-0",
          shape === "avatar" && "flex-row items-center gap-3",
          shape === "card" && "flex-row flex-wrap gap-2",
          shape !== "avatar" && shape !== "card" && "flex-col",
          shape === "block" && "min-h-0 flex-1",
          variant === "pulse" && !reduced && "animate-pulse motion-reduce:animate-none",
        )}
      >
        {body}
      </div>
    </div>
  );
}
