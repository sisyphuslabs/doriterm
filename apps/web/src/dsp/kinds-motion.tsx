import { cn, REDUCED_MOTION_QUERY, reducedMotion } from "@doriface/ui";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import {
  firstTokenColor,
  isSpan,
  partRole,
  records,
  spanClassNames,
  Spans,
  spansText,
  TONE_FILL,
  TONES,
  TOKEN_BG,
  TOKEN_TEXT,
  type Span,
} from "./spans.tsx";
import { type Json, num, object, str } from "./props.ts";

type CssStyle = CSSProperties & Partial<Record<`--${string}`, string>>;

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);
const nowMs = (): number => performance.now();

const spanList = (value: unknown): readonly Span[] => (Array.isArray(value) ? value.filter(isSpan) : []);

const TONE_CSS: Readonly<Record<string, string>> = {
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

function subscribeReducedMotion(listener: () => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const media = matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener("change", listener);
  const root = globalThis.document?.documentElement;
  const observer =
    root === undefined || typeof MutationObserver !== "function" ? undefined : new MutationObserver(listener);
  observer?.observe(root as Element, { attributes: true, attributeFilter: ["data-motion"] });
  return () => {
    media.removeEventListener("change", listener);
    observer?.disconnect();
  };
}

const reducedSnapshot = (): boolean => (typeof matchMedia === "function" ? reducedMotion() : false);

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedSnapshot, () => false);
}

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

type SkeletonVariant = "shimmer" | "pulse" | "wire";
type SkeletonShape = "text" | "avatar" | "rows" | "card" | "block";

const skeletonVariant = (value: unknown): SkeletonVariant =>
  value === "pulse" ? "pulse" : value === "wire" ? "wire" : "shimmer";
const skeletonShape = (value: unknown): SkeletonShape =>
  value === "avatar"
    ? "avatar"
    : value === "rows"
      ? "rows"
      : value === "card"
        ? "card"
        : value === "block"
          ? "block"
          : "text";

function countOf(value: unknown, fallback: number, max: number): number {
  const count = num(value);
  if (count === undefined) return fallback;
  return Math.min(Math.max(Math.trunc(count), 1), max);
}

function seededRng(id: string): () => number {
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

const TONE_TINT_BG: Readonly<Record<string, string>> = {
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

const TONE_TINT_BORDER: Readonly<Record<string, string>> = {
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

function sizeBound(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return `${value * 100}%`;
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)(ch|lines)$/.exec(value.trim());
  if (match === null) return undefined;
  const amount = Number(match[1]);
  const unit = match[2];
  if (!Number.isFinite(amount) || amount <= 0 || unit === undefined) return undefined;
  return unit === "ch" ? `${amount}ch` : `${amount * 18}px`;
}

function boundsStyle(p: Json): CssStyle {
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

function SkBlock({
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

export type ElapsedFormat = "short" | "clock";

export function formatElapsed(ms: number, format: ElapsedFormat): string {
  const safe = Number.isFinite(ms) ? Math.max(ms, 0) : 0;
  const seconds = Math.floor(safe / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  if (format === "clock") {
    return h === 0
      ? `${Math.floor(seconds / 60)}:${String(s).padStart(2, "0")}`
      : `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  if (seconds < 60) {
    const tenths = Math.floor(safe / 100);
    return `${Math.floor(tenths / 10)}.${tenths % 10}s`;
  }
  if (h === 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

const periodOf = (ms: number, format: ElapsedFormat): number => (format === "short" && ms < 60_000 ? 100 : 1000);

function dueAt(anchor: number, countdown: boolean, format: ElapsedFormat, now: number): number | null {
  const shown = countdown ? anchor - now : now - anchor;
  if (countdown && shown <= 0) return null;
  const positive = Math.max(shown, 0);
  const period = periodOf(positive, format);
  const into = positive % period;
  const wait = countdown && into > 0 ? into : period - into;
  return now + wait;
}

export function Elapsed({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const age = num(p["age"]) ?? 0;
  const stopped = num(p["stopped"]);
  const format: ElapsedFormat = p["format"] === "clock" ? "clock" : "short";
  const anchor = useMemo(() => nowMs() - age, [age]);
  const countdown = age < 0;
  const [now, setNow] = useState(nowMs);

  useEffect(() => {
    if (stopped !== undefined) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      const at = nowMs();
      setNow(at);
      const due = dueAt(anchor, countdown, format, at);
      if (due === null) return;
      timer = setTimeout(schedule, Math.max(0, due - nowMs()));
    };
    schedule();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [anchor, countdown, format, stopped]);

  const shown = stopped ?? (countdown ? anchor - now : now - anchor);
  return (
    <span
      role="timer"
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      className="whitespace-nowrap tabular-nums text-muted-foreground"
    >
      {formatElapsed(shown, format)}
    </span>
  );
}

type MeterStyle = "bar" | "ring" | "blocks" | "wave";
type MeterSize = "sm" | "md" | "lg";

interface MeterPart {
  readonly value: number;
  readonly token: string;
  readonly label: string;
  readonly hatch: boolean;
  readonly gap: boolean;
}

interface MeterMark {
  readonly at: number;
  readonly tone: string;
  readonly title: string;
  readonly icon: string | undefined;
  readonly act: string | undefined;
}

const meterStyle = (value: unknown): MeterStyle =>
  value === "ring" ? "ring" : value === "blocks" ? "blocks" : value === "wave" ? "wave" : "bar";

const meterSize = (value: unknown): MeterSize => (value === "md" ? "md" : value === "lg" ? "lg" : "sm");

function meterSteps(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 20) return undefined;
  return value;
}

function clampParts(raw: readonly Json[]): readonly MeterPart[] {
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

function parseMarks(value: unknown): readonly MeterMark[] {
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

const meterTip = (parts: readonly MeterPart[]): string =>
  parts
    .filter((part) => part.label !== "")
    .map((part) => `${part.label} ${Math.round(part.value * 100)}%`)
    .join(" · ");

function blockCounts(parts: readonly MeterPart[], cells: number): number[] {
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

function ringMark(at: number): { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number } {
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

function gapMask(marks: readonly MeterMark[], from: number, span: number): string | undefined {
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

const maskStyle = (mask: string | undefined): CssStyle | undefined =>
  mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask };

const HATCH = "repeating-linear-gradient(135deg, rgb(255 255 255 / 45%) 0 1.5px, transparent 1.5px 4px)";

function WaveBars({
  size,
  level,
  reduced,
  colorClass,
}: {
  readonly size: MeterSize;
  readonly level: number;
  readonly reduced: boolean;
  readonly colorClass: string;
}): ReactNode {
  const height = size === "lg" ? 44 : size === "md" ? 28 : 16;
  const barWidth = size === "lg" ? 3 : 2;
  const pitch = barWidth * 2;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const easeRef = useRef({ from: reduced ? level : 0, since: nowMs(), target: reduced ? level : 0 });
  const [, setFrame] = useState(0);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;
    const update = (): void => setWidth(host.clientWidth);
    update();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const at = nowMs();
    if (reduced) {
      easeRef.current = { from: level, since: at, target: level };
    } else {
      const ease = easeRef.current;
      const current = ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
      easeRef.current = { from: current, since: at, target: level };
    }
    setFrame((frame) => frame + 1);
  }, [level, reduced]);

  useEffect(() => {
    if (reduced) return undefined;
    let raf = 0;
    let last = 0;
    const tick = (time: number): void => {
      const ease = easeRef.current;
      const at = nowMs();
      const drawn = ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
      if (time - last >= 32) {
        last = time;
        setFrame((frame) => frame + 1);
      }
      if (ease.target > 0 || drawn > 0.002) {
        raf = requestAnimationFrame(tick);
      } else {
        setFrame((frame) => frame + 1);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced, level]);

  const bars = width <= 0 ? 0 : Math.max(0, Math.floor((width - 1 + barWidth) / pitch));
  const at = nowMs();
  const ease = easeRef.current;
  const drawn = reduced
    ? level
    : ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
  const time = reduced ? 0 : at / 80;
  const used = bars * pitch - barWidth;
  const start = (width - used) / 2;
  const items: ReactNode[] = [];
  for (let i = 0; i < bars; i += 1) {
    const along = (i + 0.5) / bars;
    const carrier = 0.5 + 0.5 * Math.sin(time * 0.43 + i * 0.71);
    const shimmer = 0.5 + 0.5 * Math.sin(time * 0.19 - i * 1.17);
    const swing = carrier * 0.5 + shimmer * 0.2 + 0.3;
    const envelope = 0.65 * Math.sin(Math.PI * along) + 0.35;
    const barHeight = Math.max(drawn * envelope * swing * height, barWidth);
    items.push(
      <span
        key={i}
        style={{
          position: "absolute",
          left: start + i * pitch,
          top: (height - barHeight) / 2,
          width: barWidth,
          height: barHeight,
          borderRadius: 999,
          backgroundColor: "currentColor",
          opacity: 0.45 + 0.55 * envelope,
        }}
      />,
    );
  }

  return (
    <div ref={hostRef} aria-hidden="true" className={cn("relative min-w-10 flex-1", colorClass)} style={{ height }}>
      {items}
    </div>
  );
}

export function MeterBar({
  meter,
  onAct,
}: {
  readonly meter: Record<string, unknown>;
  readonly onAct?: ((act: string) => void) | undefined;
}): ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const value = num(meter["value"]);
  const parts = clampParts(records(meter["parts"]));
  const hasParts = parts.length > 0;
  const partsTotal = parts.reduce((sum, part) => sum + part.value, 0);
  const drawnParts: readonly MeterPart[] = hasParts
    ? parts
    : [
        {
          value: value === undefined ? 0 : clamp01(value),
          token: "",
          label: "",
          hatch: false,
          gap: false,
        },
      ];
  const shownValue = value !== undefined ? clamp01(value) : hasParts ? clamp01(partsTotal) : undefined;
  const unknown = value === undefined && !hasParts;
  const style = meterStyle(meter["style"]);
  const size = meterSize(meter["size"]);
  const steps = style === "blocks" ? meterSteps(meter["steps"]) : undefined;
  const marks = parseMarks(meter["marks"]);
  const thresholds = object(meter["thresholds"]);
  const warn = num(thresholds?.["warn"]);
  const bad = num(thresholds?.["bad"]);
  const level =
    value !== undefined && bad !== undefined && value >= bad
      ? "bad"
      : value !== undefined && warn !== undefined && value >= warn
        ? "warn"
        : undefined;
  const rawTone = str(meter["tone"]);
  const tone = rawTone !== undefined && Object.hasOwn(TONE_FILL, rawTone) ? rawTone : undefined;
  const fillTone =
    tone !== undefined && tone !== "neutral"
      ? tone
      : level === "bad"
        ? "error"
        : level === "warn"
          ? "warning"
          : "accent";
  const fillClass = TONE_FILL[fillTone] ?? "bg-primary";
  const textClass = TONES[fillTone] ?? "text-primary";
  const title = str(meter["title"]) ?? meterTip(parts);
  const ariaNow = shownValue === undefined ? undefined : Math.round(shownValue * 100);
  const fixedWidth = num(meter["width"]);
  const rootStyle: CssStyle = {
    ...(shownValue === undefined ? {} : { "--sf-meter": String(shownValue) }),
    ...(fixedWidth === undefined ? {} : { width: fixedWidth }),
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || reducedMotion()) return undefined;
    const animations: Animation[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("[data-meter-grow='bar']")) {
      const width = el.style.width;
      if (width === "" || width === "0%") continue;
      animations.push(
        el.animate([{ width: "0%" }, { width }], {
          duration: 600,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        }),
      );
    }
    for (const el of root.querySelectorAll<SVGCircleElement>("[data-meter-grow='ring']")) {
      const dash = el.style.getPropertyValue("stroke-dasharray");
      if (dash === "" || dash.startsWith("0 ")) continue;
      animations.push(
        el.animate([{ strokeDasharray: "0 1" }, { strokeDasharray: dash }], {
          duration: 600,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        }),
      );
    }
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, []);

  const placed: { readonly part: MeterPart; readonly start: number }[] = [];
  let cursor = 0;
  for (const part of drawnParts) {
    placed.push({ part, start: cursor });
    cursor += part.value;
  }

  const barIcons = marks.filter((mark) => mark.icon !== undefined);
  const barTracks = barIcons.length === 0 ? undefined : gapMask(barIcons, 0, 1);

  const bar = (
    <div
      className={cn(
        "relative min-w-10 flex-1 rounded-full",
        size === "lg" ? "h-2.5" : size === "md" ? "h-1.5" : "h-1",
        barIcons.length === 0 && !unknown && "bg-muted",
      )}
      style={
        unknown
          ? { backgroundImage: "repeating-linear-gradient(90deg, var(--border) 0 4px, transparent 4px 7px)" }
          : undefined
      }
    >
      {barTracks === undefined ? null : (
        <div className="absolute inset-0 rounded-full bg-muted" style={maskStyle(barTracks)} />
      )}
      {placed.map(({ part, start }, index) => {
        const role = part.gap ? undefined : partRole(part.token);
        const color = part.gap ? undefined : role === undefined ? fillClass : (TOKEN_BG[role] ?? fillClass);
        const mask = barIcons.length === 0 ? undefined : gapMask(barIcons, start, part.value);
        const radius =
          drawnParts.length === 1
            ? "rounded-full"
            : index === 0
              ? "rounded-l-full"
              : index === drawnParts.length - 1
                ? "rounded-r-full"
                : undefined;
        const partStyle: CssStyle = {
          left: `${start * 100}%`,
          width: `${part.value * 100}%`,
          ...(part.hatch && !part.gap ? { backgroundImage: HATCH } : {}),
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };
        return (
          <div
            key={index}
            data-meter-grow="bar"
            title={part.label === "" ? undefined : part.label}
            className={cn(
              "absolute inset-y-0 transition-[width,left,background-color] duration-[400ms] ease-out",
              radius,
              color,
            )}
            style={partStyle}
          />
        );
      })}
      {marks.map((mark, index) => {
        const act = mark.act;
        const click =
          act === undefined
            ? undefined
            : (event: MouseEvent<HTMLDivElement>) => {
                event.stopPropagation();
                onAct?.(act);
              };
        if (mark.icon !== undefined) {
          return (
            <div
              key={index}
              role={act === undefined ? undefined : "button"}
              title={mark.title === "" ? undefined : mark.title}
              onClick={click}
              style={{ left: `${mark.at * 100}%` }}
              className={cn(
                "absolute top-0 bottom-0 w-px",
                act !== undefined && "cursor-pointer",
                TONES[mark.tone] ?? "text-muted-foreground",
              )}
            >
              <Glyph
                name={mark.icon}
                size={11}
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
              />
            </div>
          );
        }
        return (
          <div
            key={index}
            role={act === undefined ? undefined : "button"}
            title={mark.title === "" ? undefined : mark.title}
            onClick={click}
            style={{ left: `${mark.at * 100}%` }}
            className={cn(
              "absolute top-[-3px] bottom-[-3px] -ml-px w-0.5 rounded-sm",
              act !== undefined && "cursor-pointer",
              TONE_FILL[mark.tone] ?? "bg-muted-foreground",
            )}
          />
        );
      })}
    </div>
  );

  const ringSize = size === "lg" ? "size-6" : size === "md" ? "size-4" : "size-3";
  const ringStroke = size === "lg" ? 1.4 : size === "md" ? 2 : 2.6;
  const ring = (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cn("flex-none", ringSize)}>
      <circle cx={8} cy={8} r={6.5} fill="none" stroke="var(--border)" strokeWidth={ringStroke} />
      {placed.map(({ part, start }, index) => {
        const role = part.gap ? undefined : partRole(part.token);
        const color = role === undefined ? textClass : (TOKEN_TEXT[role] ?? textClass);
        return (
          <circle
            key={index}
            cx={8}
            cy={8}
            r={6.5}
            fill="none"
            stroke="currentColor"
            strokeWidth={ringStroke}
            pathLength={1}
            transform="rotate(-90 8 8)"
            data-meter-grow="ring"
            strokeOpacity={part.value <= 0 || part.gap ? 0 : 1}
            className={cn("transition-[stroke-dasharray,stroke-dashoffset] duration-[400ms] ease-out", color)}
            style={{ strokeDasharray: `${part.value} 1`, strokeDashoffset: -start }}
          />
        );
      })}
      {marks.map((mark, index) => {
        const line = ringMark(mark.at);
        return (
          <line
            key={index}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke="currentColor"
            strokeWidth={1.3}
            strokeLinecap="round"
            className={TONES[mark.tone] ?? "text-muted-foreground"}
          />
        );
      })}
    </svg>
  );

  const cellCount = steps ?? (size === "lg" ? 100 : size === "md" ? 50 : 20);
  const owners: number[] = [];
  if (style === "blocks") {
    blockCounts(drawnParts, cellCount).forEach((count, partIndex) => {
      for (let i = 0; i < count; i += 1) owners.push(partIndex);
    });
  }
  const blocks = (
    <div className={cn("flex flex-none", steps === undefined ? "w-[98px] flex-wrap gap-0.5" : "flex-nowrap gap-0.5")}>
      {Array.from({ length: cellCount }, (_, index) => {
        const owner = owners[index];
        const part = owner === undefined ? undefined : drawnParts[owner];
        const on = part !== undefined && !part.gap;
        const role = on && part !== undefined ? partRole(part.token) : undefined;
        const color = role === undefined ? fillClass : (TOKEN_BG[role] ?? fillClass);
        return (
          <i
            key={index}
            title={part === undefined || part.label === "" ? undefined : part.label}
            className={cn(
              "block transition-colors duration-300 motion-reduce:duration-150",
              steps === undefined ? "size-2 rounded-[2px]" : "h-2.5 w-[3px] rounded-[1.5px]",
              on ? color : "bg-muted",
            )}
            style={on && part !== undefined && part.hatch ? { backgroundImage: HATCH } : undefined}
          />
        );
      })}
    </div>
  );

  const wave = (
    <WaveBars
      size={size}
      level={hasParts ? clamp01(partsTotal) : value === undefined ? 0 : clamp01(value)}
      reduced={reduced}
      colorClass={textClass}
    />
  );

  const shape = style === "ring" ? ring : style === "blocks" ? blocks : style === "wave" ? wave : bar;
  const label = meter["label"];
  const total = meter["total"];
  return (
    <div
      ref={rootRef}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaNow}
      aria-label={str(meter["aria"])}
      title={title === "" ? undefined : title}
      data-style={style}
      data-size={size}
      data-level={level}
      data-tone={tone}
      data-steps={steps}
      className={cn(
        "min-w-0 items-center gap-2",
        style === "bar" || style === "wave"
          ? fixedWidth === undefined
            ? "flex min-w-[60px] flex-1"
            : "flex flex-none"
          : "inline-flex flex-none",
        unknown && "unknown",
      )}
      style={rootStyle}
    >
      {shape}
      {spansText(label) === "" ? null : (
        <span className="flex-none text-xs tabular-nums text-muted-foreground">
          <Spans value={label} />
        </span>
      )}
      {spansText(total) === "" ? null : (
        <span className="flex-none text-xs tabular-nums text-dim">
          <Spans value={total} />
        </span>
      )}
    </div>
  );
}

export function Meter({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const onAct =
    surface === null
      ? undefined
      : (act: string): void => {
          surface.send({ ev: "action", id: node.id, act });
        };
  return <MeterBar meter={node.p} onAct={onAct} />;
}
