import { cn } from "@doriface/ui";
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useWidthTier } from "../layout/width-tier.ts";
import type { DspNode, DspProps } from "./document.ts";
import { Glyph, hasGlyph } from "./icons.tsx";
import { useSurface, useSurfacePreedit } from "./interaction.tsx";
import { clampOffset } from "./kinds-input.tsx";
import { Popover, useAsked, type PopoverAnchor, type PopoverRect } from "./popover.tsx";
import { nonEmpty, num, object, str } from "./props.ts";

interface DisabledState {
  readonly disabled: boolean;
  readonly reason: string | undefined;
}

const disabledState = (p: DspProps): DisabledState => {
  const reason = nonEmpty(p["disabled"]);
  return { disabled: p["disabled"] === true || reason !== undefined, reason };
};

export type SwitchVariant = "default" | "compact" | "segment";

export function switchWords(labels: unknown): readonly [string, string] {
  const list = Array.isArray(labels) ? labels : [];
  const word = (index: number, fallback: string): string => {
    const value = list[index];
    return typeof value === "string" ? value : fallback;
  };
  return [word(0, "Off"), word(1, "On")];
}

export function Switch({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: SwitchVariant =
    p["variant"] === "compact" ? "compact" : p["variant"] === "segment" ? "segment" : "default";
  const label = str(p["label"]) ?? "";
  const hint = str(p["hint"]) ?? "";
  const words = switchWords(p["labels"]);
  const { disabled, reason } = disabledState(p);
  const [askedOn, askOn] = useAsked<boolean>(p["on"] === true);
  const on = askedOn ?? p["on"] === true;
  const title = reason ?? str(p["title"]);

  const flip = (next: boolean): void => {
    if (surface === null || disabled || next === on) return;
    askOn(next);
    surface.send({ ev: "change", id: node.id, value: next });
  };

  const text =
    label !== "" || hint !== "" ? (
      <span className="sf-switch-text flex min-w-0 flex-col gap-0.5">
        {label === "" ? null : <span className="sf-switch-label truncate text-foreground">{label}</span>}
        {hint === "" ? null : <span className="sf-switch-hint text-xs text-muted-foreground">{hint}</span>}
      </span>
    ) : null;

  const track =
    variant === "segment" ? (
      <span className="sf-switch-seg relative inline-flex h-7 shrink-0 items-center rounded-lg bg-muted p-0.5 text-xs font-medium">
        <span
          aria-hidden="true"
          className={cn(
            "sf-switch-thumb absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-full bg-primary/15" : "translate-x-0 bg-card shadow-sm",
          )}
        />
        {[words[0], words[1]].map((word, index) => {
          const want = index === 1;
          return (
            <span
              key={index}
              onClick={(event) => {
                event.stopPropagation();
                flip(want);
              }}
              className={cn(
                "sf-switch-opt relative z-[1] inline-flex min-w-12 items-center justify-center px-2.5",
                index === 0 ? "off" : "on",
                want === on ? (want ? "text-primary" : "text-foreground") : "text-muted-foreground",
              )}
            >
              {word}
            </span>
          );
        })}
      </span>
    ) : variant === "compact" ? (
      <span
        aria-hidden="true"
        className={cn(
          "sf-switch-track relative inline-flex h-[15px] w-[26px] shrink-0 items-center rounded-full p-[1.5px] transition-colors duration-200 motion-reduce:transition-none",
          on ? "bg-primary" : "bg-muted-foreground/35",
        )}
      >
        <span
          className={cn(
            "sf-switch-knob size-3 rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-[11px]" : "translate-x-0",
          )}
        />
      </span>
    ) : (
      <span
        aria-hidden="true"
        className={cn(
          "sf-switch-track relative inline-flex h-[22px] w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 motion-reduce:transition-none",
          on ? "bg-primary" : "bg-muted-foreground/35",
        )}
      >
        <span
          className={cn(
            "sf-switch-knob size-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-[14px]" : "translate-x-0",
          )}
        />
      </span>
    );

  return (
    <div
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      aria-label={label === "" ? undefined : label}
      data-id={node.id}
      data-variant={variant}
      tabIndex={-1}
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => flip(!on)}
      className={cn(
        "sf sf-switch inline-flex min-w-0 items-center",
        variant === "default" && "text-[13px]",
        variant === "default" && (text === null ? "w-auto" : "row w-full justify-between gap-4"),
        variant === "compact" && "gap-1.5 text-[12.5px]",
        variant === "segment" && "gap-2 text-[12.5px]",
        on && "on",
        disabled && "disabled",
        disabled ? "cursor-default opacity-45" : "cursor-pointer",
      )}
    >
      {variant === "compact" ? (
        <>
          {track}
          {text}
        </>
      ) : (
        <>
          {text}
          {track}
        </>
      )}
    </div>
  );
}

export type SliderFormat = "number" | "percent" | "duration";

export interface SliderSpec {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly decimals: number;
  readonly format: SliderFormat;
  readonly unit: string;
  readonly range: boolean;
  readonly accent: boolean;
  readonly disabled: boolean;
  readonly reason: string | undefined;
  readonly input: boolean;
  readonly ticks: readonly number[];
}

export interface SliderValues {
  readonly range: boolean;
  readonly values: readonly [number, number];
}

const SLIDER_MAX_DECIMALS = 6;
const SLIDER_STEP_TICKS = 40;
const SLIDER_MAX_TICKS = 100;

const roundHalfAway = (value: number): number => (value === 0 ? 0 : Math.sign(value) * Math.round(Math.abs(value)));

function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  const rounded = roundHalfAway(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
}

export function sliderDefaultStep(span: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const exponent = Math.floor(Math.log10(span)) - 2;
  return exponent >= 0 ? 10 ** exponent : 1 / 10 ** -exponent;
}

export function sliderDecimals(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const text = String(Math.abs(value));
  const exponent = text.indexOf("e-");
  if (exponent < 0) {
    const dot = text.indexOf(".");
    return dot < 0 ? 0 : text.length - dot - 1;
  }
  const mantissa = text.slice(0, exponent);
  const dot = mantissa.indexOf(".");
  const fraction = dot < 0 ? 0 : mantissa.length - dot - 1;
  return fraction + Number(text.slice(exponent + 2));
}

export function clampSlider(value: number, min: number, max: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  if (Number.isNaN(value)) return low;
  return Math.min(Math.max(value, low), high);
}

export function snapSliderValue(value: number, min: number, max: number, step: number, decimals: number): number {
  const high = Math.max(min, max);
  const clamped = clampSlider(value, min, high);
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const n = roundHalfAway((clamped - min) / safeStep);
  const stepped = Math.min(min + n * safeStep, high);
  return roundTo(stepped, Math.min(Math.max(Math.trunc(decimals), 0), SLIDER_MAX_DECIMALS));
}

function sliderPair(value: unknown): readonly [unknown, unknown] | undefined {
  if (Array.isArray(value) && value.length >= 2) return [value[0], value[1]];
  const record = object(value);
  if (record !== undefined && ("lo" in record || "hi" in record)) return [record["lo"], record["hi"]];
  return undefined;
}

export function parseSliderValue(
  value: unknown,
  min: number,
  max: number,
  step: number,
  decimals: number,
): SliderValues {
  const pair = sliderPair(value);
  if (pair !== undefined) {
    const first = snapSliderValue(num(pair[0]) ?? min, min, max, step, decimals);
    const second = snapSliderValue(num(pair[1]) ?? max, min, max, step, decimals);
    const values: readonly [number, number] = first <= second ? [first, second] : [second, first];
    return { range: true, values };
  }
  const single = snapSliderValue(num(value) ?? min, min, max, step, decimals);
  return { range: false, values: [single, single] };
}

const ATTACHED_UNITS: ReadonlySet<string> = new Set(["%", "‰", "°", "×", "x", "′", "″", "'", '"']);

function formatNumber(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return fixed.startsWith("-") && Array.from(fixed.slice(1)).every((char) => char === "0" || char === ".")
    ? fixed.slice(1)
    : fixed;
}

function trimDuration(value: number): string {
  const trimmed = value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "-0" ? "0" : trimmed;
}

function durationText(ms: number): string {
  const magnitude = Math.abs(ms);
  if (magnitude === 0) return "0";
  if (magnitude < 1000) return `${trimDuration(ms)} ms`;
  if (magnitude < 60_000) return `${trimDuration(ms / 1000)} s`;
  const minutes = Math.floor(magnitude / 60_000);
  const seconds = roundHalfAway((magnitude - minutes * 60_000) / 1000);
  const signedMinutes = ms < 0 ? -minutes : minutes;
  return seconds === 0 ? `${signedMinutes} min` : `${signedMinutes} min ${seconds} s`;
}

export function formatSliderValue(value: number, decimals: number, format: SliderFormat, unit: string): string {
  if (format === "percent") {
    const precision = Math.max(decimals - 2, 0);
    return `${(value * 100).toFixed(precision)}%`;
  }
  if (format === "duration") return durationText(value);
  const text = formatNumber(value, decimals);
  if (unit === "") return text;
  return ATTACHED_UNITS.has(unit) ? `${text}${unit}` : `${text} ${unit}`;
}

export function sliderValueText(
  values: readonly [number, number],
  range: boolean,
  decimals: number,
  format: SliderFormat,
  unit: string,
): string {
  const low = formatSliderValue(values[0], decimals, format, unit);
  if (!range) return low;
  return `${low} – ${formatSliderValue(values[1], decimals, format, unit)}`;
}

export function sliderTickFractions(
  ticks: unknown,
  min: number,
  max: number,
  step: number,
  accent: boolean,
  stepped: boolean,
): readonly number[] {
  const span = max - min;
  if (!(span > 0)) return [];
  const everyStep = (cap: number): readonly number[] => {
    const count = Math.floor(span / step + 1e-9);
    if (!(count >= 1) || count > cap) return [];
    const fractions = Array.from({ length: count + 1 }, (_, index) => (index * step) / span);
    const last = fractions[fractions.length - 1];
    if (last !== undefined && last < 1 - 1e-9) fractions.push(1);
    return fractions;
  };
  if (ticks === undefined || ticks === null) return accent && stepped ? everyStep(SLIDER_STEP_TICKS) : [];
  if (ticks === true) return everyStep(SLIDER_MAX_TICKS);
  if (typeof ticks === "number" && Number.isFinite(ticks)) {
    const count = Math.floor(ticks);
    if (count < 1 || count > SLIDER_MAX_TICKS) return [];
    return Array.from({ length: count + 1 }, (_, index) => index / count);
  }
  if (Array.isArray(ticks)) {
    return ticks
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
      .filter((value) => value >= min && value <= max)
      .slice(0, SLIDER_MAX_TICKS)
      .map((value) => (value - min) / span);
  }
  return [];
}

export function sliderSpec(p: DspProps): SliderSpec {
  const min = num(p["min"]) ?? 0;
  const max = Math.max(num(p["max"]) ?? 100, min);
  const given = num(p["step"]);
  const stepped = given !== undefined && given > 0;
  const step = stepped ? given : sliderDefaultStep(max - min);
  const decimals = Math.min(Math.max(sliderDecimals(step), sliderDecimals(min)), SLIDER_MAX_DECIMALS);
  const format: SliderFormat =
    p["format"] === "percent" ? "percent" : p["format"] === "duration" ? "duration" : "number";
  const unit = (str(p["unit"]) ?? "").trim();
  const accent = p["variant"] === "accent";
  const { disabled, reason } = disabledState(p);
  return {
    min,
    max,
    step,
    decimals,
    format,
    unit,
    range: sliderPair(p["value"]) !== undefined,
    accent,
    disabled,
    reason,
    input: p["input"] === true,
    ticks: sliderTickFractions(p["ticks"], min, max, step, accent, stepped),
  };
}

function sliderWidestChars(spec: SliderSpec): number {
  const middle = snapSliderValue((spec.min + spec.max) / 2, spec.min, spec.max, spec.step, spec.decimals);
  const widest = Math.max(
    ...[spec.min, spec.max, middle].map(
      (value) => Array.from(formatSliderValue(value, spec.decimals, spec.format, spec.unit)).length,
    ),
  );
  return spec.range ? widest * 2 + 3 : widest;
}

function sameSliderValues(first: readonly [number, number], second: readonly [number, number]): boolean {
  return first[0] === second[0] && first[1] === second[1];
}

function sliderEventValue(range: boolean, values: readonly [number, number]): number | readonly [number, number] {
  return range ? [values[0], values[1]] : values[0];
}

interface SliderDrag {
  thumb: 0 | 1;
  readonly from: readonly [number, number];
}

export function Slider({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const spec = sliderSpec(p);
  const parsed = parseSliderValue(p["value"], spec.min, spec.max, spec.step, spec.decimals);
  const [asked, ask] = useAsked<readonly [number, number]>({
    range: spec.range,
    values: parsed.values,
    disabled: spec.disabled,
  });
  const [dragging, setDragging] = useState<0 | 1 | null>(null);
  const dragRef = useRef<SliderDrag | null>(null);
  const localRef = useRef<readonly [number, number] | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!spec.disabled) return;
    dragRef.current = null;
    localRef.current = null;
    setDragging(null);
  }, [spec.disabled]);

  const raw = asked ?? parsed.values;
  const first = snapSliderValue(raw[0], spec.min, spec.max, spec.step, spec.decimals);
  const second = spec.range ? snapSliderValue(raw[1], spec.min, spec.max, spec.step, spec.decimals) : first;
  const shown: readonly [number, number] = first <= second ? [first, second] : [second, first];

  const valueAt = (clientX: number): number | null => {
    const rail = railRef.current;
    if (rail === null) return null;
    const rect = rail.getBoundingClientRect();
    const fraction = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
    return snapSliderValue(spec.min + fraction * (spec.max - spec.min), spec.min, spec.max, spec.step, spec.decimals);
  };

  const moveThumb = (values: readonly [number, number], thumb: 0 | 1, target: number): readonly [number, number] => {
    if (!spec.range) return [target, target];
    return thumb === 0 ? [Math.min(target, values[1]), values[1]] : [values[0], Math.max(target, values[0])];
  };

  const nearestThumb = (values: readonly [number, number], target: number): 0 | 1 => {
    const lowDistance = Math.abs(target - values[0]);
    const highDistance = Math.abs(target - values[1]);
    if (lowDistance < highDistance) return 0;
    return highDistance < lowDistance || target > values[1] || values[1] < spec.max ? 1 : 0;
  };

  const sendInput = (values: readonly [number, number]): void => {
    if (surface === null || spec.disabled || !spec.input) return;
    surface.send({ ev: "input", id: node.id, value: sliderEventValue(spec.range, values) });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (surface === null || spec.disabled) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = shown;
    const thumb: 0 | 1 = spec.range ? nearestThumb(values, target) : 0;
    dragRef.current = { thumb, from: values };
    const next = moveThumb(values, thumb, target);
    localRef.current = next;
    if (!sameSliderValues(next, values)) ask(next);
    setDragging(thumb);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A synthetic pointer id has no capture; the drag still works while the pointer stays over the track.
    }
    if (!sameSliderValues(next, values)) sendInput(next);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (spec.disabled) return;
    const drag = dragRef.current;
    if (drag === null) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = localRef.current ?? shown;
    if (spec.range && values[0] === values[1] && target !== values[0]) {
      drag.thumb = target > values[1] ? 1 : 0;
    }
    const next = moveThumb(values, drag.thumb, target);
    if (sameSliderValues(next, values)) return;
    localRef.current = next;
    ask(next);
    sendInput(next);
  };

  const release = (): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    dragRef.current = null;
    setDragging(null);
    const values = localRef.current ?? shown;
    localRef.current = null;
    if (surface === null || spec.disabled) return;
    if (!sameSliderValues(values, drag.from)) {
      surface.send({ ev: "change", id: node.id, value: sliderEventValue(spec.range, values) });
    }
  };

  const fraction = (value: number): number => {
    const span = spec.max - spec.min;
    if (!(span > 0)) return 0;
    return Math.min(Math.max((value - spec.min) / span, 0), 1);
  };
  const lowFraction = fraction(shown[0]);
  const highFraction = fraction(shown[1]);
  const fillLeft = spec.range ? lowFraction : 0;
  const fillWidth = spec.range ? highFraction - lowFraction : lowFraction;
  const valueText = sliderValueText(shown, spec.range, spec.decimals, spec.format, spec.unit);
  const widthEm = Math.max(sliderWidestChars(spec), 7) * 0.6;
  const label = str(p["label"]) ?? "";
  const thumbLabel = (thumb: 0 | 1): string | undefined => {
    if (!spec.range) return label === "" ? undefined : label;
    const side = thumb === 0 ? "minimum" : "maximum";
    return label === "" ? (thumb === 0 ? "Minimum" : "Maximum") : `${label}, ${side}`;
  };
  const tickFractions = spec.ticks;
  const labelNode =
    label === "" ? null : (
      <span
        className={cn(
          "sf-slider-label shrink-0 whitespace-nowrap",
          spec.accent ? "font-medium text-foreground" : "text-xs text-muted-foreground",
        )}
      >
        {label}
      </span>
    );

  const thumbNode = (thumb: 0 | 1, value: number, position: number, text: string): ReactNode => {
    const held = dragging === thumb;
    return (
      <span
        key={thumb}
        role="slider"
        aria-orientation="horizontal"
        aria-label={thumbLabel(thumb)}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        aria-valuenow={value}
        aria-valuetext={text}
        aria-disabled={spec.disabled}
        className={cn(
          "sf-slider-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm",
          thumb === 0 ? "lo" : "hi",
          spec.accent ? "size-4 border-[2.5px] border-primary bg-card" : "size-3.5 border border-border bg-white",
          held && (spec.accent ? "scale-[1.12]" : "scale-[1.14]"),
          dragging === null && "transition-all duration-150 motion-reduce:transition-none",
        )}
        style={{ left: `${position * 100}%` }}
      >
        {spec.accent ? (
          <span
            aria-hidden="true"
            className={cn(
              "sf-slider-bubble pointer-events-none absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 text-[11px] font-medium text-background shadow-sm transition-opacity duration-150 motion-reduce:transition-none",
              held ? "opacity-100" : "opacity-0 group-hover/track:opacity-100",
            )}
          >
            {text}
          </span>
        ) : null}
      </span>
    );
  };

  const track = (
    <div
      title={spec.reason}
      className={cn(
        "sf-slider-track group/track relative flex min-w-0 flex-1 touch-none flex-col",
        spec.disabled ? "cursor-default" : "cursor-pointer",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        ref={railRef}
        className={cn(
          "sf-slider-rail relative w-full rounded-full",
          spec.accent ? "my-1.5 h-1.5 bg-muted" : "my-2 h-1 bg-border",
        )}
      >
        <div
          className={cn(
            "sf-slider-fill absolute inset-y-0 rounded-full",
            spec.accent ? "bg-primary" : "bg-muted-foreground/70",
            dragging === null && "transition-all duration-150 motion-reduce:transition-none",
          )}
          style={{ left: `${fillLeft * 100}%`, width: `${fillWidth * 100}%` }}
        />
        {tickFractions.length === 0 ? null : (
          <div className="sf-slider-ticks pointer-events-none absolute inset-0" aria-hidden="true">
            {tickFractions.map((tick, index) => (
              <i
                key={index}
                className="sf-slider-tick absolute top-full mt-0.5 h-1 w-px -translate-x-1/2 bg-muted-foreground/50"
                style={{ left: `${tick * 100}%` }}
              />
            ))}
          </div>
        )}
        {thumbNode(0, shown[0], lowFraction, formatSliderValue(shown[0], spec.decimals, spec.format, spec.unit))}
        {spec.range
          ? thumbNode(1, shown[1], highFraction, formatSliderValue(shown[1], spec.decimals, spec.format, spec.unit))
          : null}
      </div>
      {spec.accent ? (
        <div
          className={cn(
            "sf-slider-ends flex justify-between text-[11.5px] tabular-nums text-muted-foreground",
            tickFractions.length === 0 ? "mt-0.5" : "mt-2",
          )}
          aria-hidden="true"
        >
          <span className="lo">{formatSliderValue(spec.min, spec.decimals, spec.format, spec.unit)}</span>
          <span className="hi">{formatSliderValue(spec.max, spec.decimals, spec.format, spec.unit)}</span>
        </div>
      ) : null}
    </div>
  );

  return (
    <div
      data-id={node.id}
      data-variant={spec.accent ? "accent" : "default"}
      title={spec.reason ?? str(p["title"])}
      className={cn(
        "sf sf-slider flex min-w-0",
        spec.accent ? "flex-col gap-1" : "items-center gap-3",
        spec.range && "range",
        tickFractions.length > 0 && "ticked",
        spec.disabled && "disabled",
        dragging !== null && "drag",
        spec.disabled && "opacity-45",
      )}
    >
      {spec.accent ? (
        <>
          <div className="flex min-w-0 items-center justify-between gap-3 text-[12.5px]">
            {labelNode}
            <span
              className="sf-slider-value ml-auto shrink-0 whitespace-nowrap tabular-nums text-foreground"
              style={{ minWidth: `${widthEm}em` }}
              aria-hidden="true"
            >
              {valueText}
            </span>
          </div>
          {track}
        </>
      ) : (
        <>
          {labelNode}
          {track}
          <span
            className="sf-slider-value shrink-0 text-right text-xs tabular-nums text-muted-foreground"
            style={{ minWidth: `${widthEm}em` }}
            aria-hidden="true"
          >
            {valueText}
          </span>
        </>
      )}
    </div>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
  readonly group: string | undefined;
  readonly disabled: boolean;
}

export interface SelectGroup {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

/** The groups the options fall into in the order they first appear, each named by `labels` when it has a name for it. */
/**
 * A name hasGlyph rejects (e.g. an unrecognized provider mark) falls back to the same neutral "cpu" glyph the
 * extension's own providerIcon() already promises server-side, rather than a blank space the width of an icon.
 */
export function groupGlyphName(icon: string | undefined): string {
  return icon !== undefined && hasGlyph(icon) ? icon : "cpu";
}

export function selectGroups(
  options: readonly SelectOption[],
  labels: Readonly<Record<string, unknown>> | undefined,
): readonly SelectGroup[] {
  const counts = new Map<string, number>();
  for (const option of options) {
    if (option.group !== undefined) counts.set(option.group, (counts.get(option.group) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, label: nonEmpty(labels?.[id]) ?? id, count }));
}

/** The group tab a tabbed list shows: every group while a query is typed, else the tab picked, else the current option's own. */
export function selectTab(
  groups: readonly SelectGroup[],
  picked: string | null | undefined,
  currentGroup: string | undefined,
  query: string,
): string | null {
  if (query !== "") return null;
  const wanted = picked === undefined ? (currentGroup ?? null) : picked;
  return groups.some((group) => group.id === wanted) ? wanted : null;
}

/** Whether a tabbed list on a phone still asks for a provider: until one is picked, and while no query is typed. */
export function selectChoosesGroup(
  compact: boolean,
  tabbed: boolean,
  picked: string | null | undefined,
  query: string,
): boolean {
  return compact && tabbed && query === "" && picked === undefined;
}

export interface SelectTextPart {
  readonly text: string;
  readonly hit: boolean;
}

export function parseSelectOptions(value: unknown): readonly SelectOption[] {
  if (!Array.isArray(value)) return [];
  const options: SelectOption[] = [];
  for (const raw of value) {
    if (typeof raw === "string") {
      options.push({
        value: raw,
        label: raw,
        detail: undefined,
        icon: undefined,
        group: undefined,
        disabled: false,
      });
      continue;
    }
    const record = object(raw);
    if (record === undefined) continue;
    const optionValue = str(record["value"]);
    if (optionValue === undefined) continue;
    options.push({
      value: optionValue,
      label: nonEmpty(record["label"]) ?? optionValue,
      detail: nonEmpty(record["detail"]),
      icon: nonEmpty(record["icon"]),
      group: nonEmpty(record["group"]),
      disabled: record["disabled"] === true,
    });
  }
  return options;
}

const lowerChar = (char: string): string => Array.from(char.toLowerCase())[0] ?? char;

export function selectMatchIndices(text: string, query: string): readonly number[] {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  const chars = Array.from(text);
  const haystack = chars.map(lowerChar);
  const needle = Array.from(trimmed).map(lowerChar);
  for (let at = 0; at + needle.length <= haystack.length; at += 1) {
    if (needle.every((char, offset) => haystack[at + offset] === char)) {
      return Array.from({ length: needle.length }, (_, offset) => at + offset);
    }
  }
  const hits: number[] = [];
  let from = 0;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at < 0) return [];
    hits.push(at);
    from = at + 1;
  }
  return hits;
}

export function markSelectLabel(text: string, query: string): readonly SelectTextPart[] {
  const chars = Array.from(text);
  const hits = selectMatchIndices(text, query);
  if (hits.length === 0) return chars.length === 0 ? [] : [{ text, hit: false }];
  const marks = new Set(hits);
  const parts: SelectTextPart[] = [];
  let start = 0;
  let current = marks.has(0);
  for (let index = 1; index <= chars.length; index += 1) {
    const hit = index < chars.length && marks.has(index);
    if (index === chars.length || hit !== current) {
      parts.push({ text: chars.slice(start, index).join(""), hit: current });
      start = index;
      current = hit;
    }
  }
  return parts;
}

export function selectActiveValue(
  options: readonly SelectOption[],
  value: string | undefined,
  active: string | undefined,
): string | undefined {
  if (active !== undefined && options.some((option) => option.value === active)) return active;
  return value;
}

export function selectCountLabel(shown: number, total: unknown, query: string): string | undefined {
  if (query === "") return undefined;
  const totalCount = typeof total === "number" && Number.isFinite(total) && total >= 0 ? Math.trunc(total) : undefined;
  return totalCount !== undefined && totalCount !== shown ? `${shown} of ${totalCount}` : String(shown);
}

export function selectEmptyText(empty: unknown, search: boolean, query: string): string {
  const given = nonEmpty(empty);
  if (given !== undefined) return given;
  return search && query !== "" ? "No matches" : "No options";
}

function MarkedSelectText({ text, query }: { readonly text: string; readonly query: string }): ReactNode {
  const parts = markSelectLabel(text, query);
  return parts.map((part, index) =>
    part.hit ? (
      <mark key={index} className="sf-mark rounded-sm bg-primary/20 text-inherit">
        {part.text}
      </mark>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}

export function SelectSearchLine({
  query,
  cursor,
  count,
  placeholder,
}: {
  readonly query: string;
  readonly cursor: number;
  readonly count: string | undefined;
  readonly placeholder: string;
}): ReactNode {
  const at = clampOffset(cursor, query);
  const preedit = useSurfacePreedit();
  const caret = (
    <span className="relative inline-block h-[1.05em] w-0 align-middle" aria-hidden="true">
      <span className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-primary motion-safe:animate-pulse" />
    </span>
  );
  return (
    <>
      <span className="sf-select-find-ic inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true">
        <Glyph name="search" size={14} />
      </span>
      <span className="sf-select-field flex min-w-0 flex-1 items-center overflow-hidden whitespace-pre">
        {query === "" && preedit === "" ? (
          <>
            {caret}
            <span className="sf-select-ph truncate text-muted-foreground">{placeholder}</span>
          </>
        ) : (
          <>
            {at > 0 ? <span className="sf-select-q">{query.slice(0, at)}</span> : null}
            {preedit !== "" ? (
              <span data-dsp-preedit="" className="bg-muted text-foreground underline decoration-1 underline-offset-2">
                {preedit}
              </span>
            ) : (
              caret
            )}
            {at < query.length ? <span className="sf-select-q">{query.slice(at)}</span> : null}
          </>
        )}
      </span>
      {count === undefined ? null : (
        <span className="sf-select-count shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {count}
        </span>
      )}
    </>
  );
}

export function Select({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const quiet = p["variant"] === "quiet";
  const small = p["size"] === "sm";
  const options = parseSelectOptions(p["options"]);
  const groupIcons = object(p["groupIcons"]);
  const groupLabels = object(p["groupLabels"]);
  const groups = selectGroups(options, groupLabels);
  const tabbed = p["tabs"] === true && groups.length > 0;
  const allLabel = nonEmpty(p["allLabel"]) ?? "All";
  const iconFor = (option: SelectOption): string | undefined =>
    option.icon ?? (option.group === undefined ? undefined : str(groupIcons?.[option.group]));
  const propValue = str(p["value"]);
  const label = str(p["label"]) ?? "";
  const placeholder = str(p["placeholder"]) ?? "";
  const query = str(p["query"]) ?? "";
  const cursor = clampOffset(p["cursor"], query);
  const search = p["search"] === true;
  const { disabled, reason } = disabledState(p);
  const name = str(p["aria"]) ?? (label !== "" ? label : undefined);
  const [askedOpen, askOpen] = useAsked<boolean>(p["open"] === true);
  const [askedValue, askValue] = useAsked<string | undefined>(propValue);
  const open = surface !== null && !disabled && (askedOpen ?? p["open"] === true);
  const value = askedValue ?? propValue;
  const active = selectActiveValue(options, value, str(p["active"]));
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<PopoverRect | null>(null);
  const [menuBox, setMenuBox] = useState<{ readonly width: number; readonly height: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setRect(null);
      setMenuBox(null);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) return;
    const box = trigger.getBoundingClientRect();
    setRect((previous) =>
      previous !== null &&
      previous.left === box.left &&
      previous.top === box.top &&
      previous.right === box.right &&
      previous.bottom === box.bottom
        ? previous
        : { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
    );
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const content = contentRef.current;
    if (content === null) return;
    const next = { width: content.offsetWidth + 10, height: content.offsetHeight + 10 };
    setMenuBox((previous) =>
      previous !== null && previous.width === next.width && previous.height === next.height ? previous : next,
    );
  });

  useLayoutEffect(() => {
    if (!open) return;
    const rows = rowsRef.current;
    const row = activeRowRef.current;
    if (rows === null || row === null) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < rows.scrollTop) rows.scrollTop = top;
    else if (bottom > rows.scrollTop + rows.clientHeight) rows.scrollTop = bottom - rows.clientHeight;
  }, [open, active, options.length, small, search, quiet]);

  const current = options.find((option) => option.value === value);
  const shownText = nonEmpty(p["shown"]) ?? current?.label ?? value;
  const shownIcon = nonEmpty(p["shownIcon"]) ?? (current === undefined ? undefined : iconFor(current));
  const [pickedTab, pickTab] = useState<string | null | undefined>(undefined);
  const compact = useWidthTier() === "compact";
  const choosingGroup = selectChoosesGroup(compact, tabbed, pickedTab, query);
  const tab = tabbed ? selectTab(groups, pickedTab, current?.group, query) : null;
  useEffect(() => {
    if (!open) pickTab(undefined);
  }, [open]);
  const visible = tab === null ? options : options.filter((option) => option.group === tab);
  const rowHeight = small ? 26 : 30;
  const emptyText = selectEmptyText(p["empty"], search, query);
  const countLabel = selectCountLabel(options.length, p["total"], query);
  const searchPlaceholder = placeholder !== "" ? placeholder : "Search…";
  const triggerPlaceholder = placeholder !== "" ? placeholder : "Select…";
  const searching = search && !quiet && open;

  const toggleOpen = (): void => {
    if (surface === null || disabled) return;
    if (open && search && !quiet) return;
    const next = !open;
    openRef.current = next;
    askOpen(next);
    surface.send({ ev: "toggle", id: node.id, open: next });
  };

  const pick = (option: SelectOption): void => {
    if (surface === null || disabled || option.disabled) return;
    const changed = value !== option.value;
    openRef.current = false;
    askValue(option.value);
    askOpen(false);
    if (changed) surface.send({ ev: "change", id: node.id, value: option.value });
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const closeOutside = (): void => {
    if (surface === null || !openRef.current) return;
    openRef.current = false;
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  // What the person can see: a phone's soft keyboard shrinks the visual viewport, not the layout one.
  const viewportHeight = typeof window === "undefined" ? 768 : (window.visualViewport?.height ?? window.innerHeight);
  const alignEnd = rect !== null && menuBox !== null && rect.left + menuBox.width > viewportWidth - 8;
  const flipUp =
    rect !== null &&
    menuBox !== null &&
    viewportHeight - rect.bottom < menuBox.height + 8 &&
    rect.top > menuBox.height + 8;
  const anchor: PopoverAnchor | null =
    rect === null ? null : { rect, align: alignEnd ? "end" : "start", trigger: triggerRef.current };
  const popoverStyle: CSSProperties | undefined =
    flipUp && rect !== null && menuBox !== null ? { top: Math.max(8, rect.top - 4 - menuBox.height) } : undefined;

  const rows = visible.map((option, index) => {
    const previous = index > 0 ? visible[index - 1] : undefined;
    const header = tab === null && option.group !== undefined && option.group !== previous?.group;
    const icon = iconFor(option);
    const isCurrent = option.value === value;
    const isActive = option.value === active;
    return (
      <Fragment key={`${index}-${option.value}`}>
        {header ? (
          <div
            role="presentation"
            className="mi-sec sf-select-group px-2 py-1 text-[11px] font-medium text-muted-foreground"
          >
            {groups.find((group) => group.id === option.group)?.label ?? option.group}
          </div>
        ) : null}
        <div
          ref={isActive ? activeRowRef : undefined}
          role="option"
          data-i={index}
          aria-selected={isCurrent}
          aria-disabled={option.disabled || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(option)}
          className={cn(
            "sf-select-opt mi flex min-w-0 items-center gap-2 rounded-md px-2",
            small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
            option.disabled ? "cursor-default opacity-45" : "cursor-pointer hover:bg-muted",
            isActive && !option.disabled && "sel bg-muted",
            isCurrent && (quiet ? "cur bg-muted font-medium" : "cur"),
          )}
        >
          {quiet ? null : (
            <span
              className="mi-ck inline-flex w-4 shrink-0 items-center justify-center text-primary"
              aria-hidden="true"
            >
              {isCurrent ? <Glyph name="check" size={14} /> : null}
            </span>
          )}
          {icon !== undefined && hasGlyph(icon) ? (
            <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
              <Glyph name={icon} size={small ? 12 : 14} />
            </span>
          ) : null}
          <span className="sf-select-name min-w-0 flex-1 truncate">
            {search ? <MarkedSelectText text={option.label} query={query} /> : option.label}
          </span>
          {option.detail === undefined ? null : (
            <span className="sub min-w-0 max-w-[55%] truncate font-mono text-[11.5px] tabular-nums text-muted-foreground">
              {option.detail}
            </span>
          )}
        </div>
      </Fragment>
    );
  });

  return (
    <div
      data-id={node.id}
      data-variant={quiet ? "quiet" : "field"}
      data-size={small ? "sm" : "md"}
      className={cn(
        "sf sf-select relative inline-flex min-w-0 max-w-full flex-col self-start",
        p["fixed"] === true && "shrink-0",
        open && "open",
        search && "search",
        disabled && "disabled",
      )}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={name}
        aria-disabled={disabled || undefined}
        title={reason ?? str(p["title"])}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleOpen}
        className={cn(
          "sf-select-btn inline-flex min-w-0 max-w-full items-center gap-1.5 text-left font-sans transition-colors duration-150 motion-reduce:transition-none",
          quiet
            ? cn(
                "rounded-md text-[12.5px] font-medium text-foreground",
                small ? "h-[22px] px-1.5" : "h-7 px-2",
                open ? "bg-muted" : "hover:bg-muted",
              )
            : cn(
                "rounded-lg border bg-card text-[13px]",
                small ? "h-[26px] px-2" : "h-[30px] px-2.5",
                open
                  ? "border-primary/60 ring-[3px] ring-primary/15"
                  : "border-border hover:border-muted-foreground/40",
              ),
          searching && "searching",
          shownText === undefined && "empty",
          disabled ? "cursor-default opacity-45" : "cursor-pointer",
        )}
      >
        {searching ? (
          <SelectSearchLine query={query} cursor={cursor} count={countLabel} placeholder={searchPlaceholder} />
        ) : (
          <>
            {shownIcon !== undefined && hasGlyph(shownIcon) ? (
              <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
                <Glyph name={shownIcon} size={small ? 12 : 14} />
              </span>
            ) : null}
            {label === "" ? null : <span className="sf-select-label shrink-0 text-muted-foreground">{label}</span>}
            <span
              className={cn(
                "sf-select-v v min-w-0 truncate",
                shownText === undefined
                  ? "ph text-muted-foreground"
                  : quiet
                    ? "font-medium text-foreground"
                    : "text-foreground",
              )}
            >
              {shownText ?? triggerPlaceholder}
            </span>
            <Glyph name="chev" size={12} className="sf-select-chev shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
      {open && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={(closeReason) => {
            if (closeReason === "escape") {
              if (!openRef.current) return;
              openRef.current = false;
              askOpen(false);
              surface?.send({ ev: "toggle", id: node.id, open: false });
              return;
            }
            closeOutside();
          }}
          role="listbox"
          label={name}
          style={popoverStyle}
          className={cn(
            "min-w-40 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-lg",
            tabbed && compact ? "w-[calc(100vw-1rem)]" : "w-max",
          )}
        >
          <div ref={contentRef} className={cn("min-w-0", tabbed && !compact && "flex items-start gap-1")}>
            {tabbed && !compact ? (
              <div
                role="tablist"
                aria-orientation="vertical"
                aria-label={name}
                className="sf-select-tabs flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border pr-1"
                style={{ maxHeight: `${rowHeight * 10}px` }}
              >
                {[
                  { id: null, label: allLabel, count: options.length, icon: undefined },
                  ...groups.map((group) => ({
                    id: group.id,
                    label: group.label,
                    count: group.count,
                    icon: str(groupIcons?.[group.id]),
                  })),
                ].map((entry) => (
                  <button
                    key={entry.id ?? ""}
                    type="button"
                    role="tab"
                    aria-selected={tab === entry.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickTab(entry.id)}
                    className={cn(
                      "sf-select-tab flex min-w-0 items-center gap-2 rounded-md px-2 text-left",
                      small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
                      tab === entry.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {entry.icon !== undefined && hasGlyph(entry.icon) ? (
                      <Glyph name={entry.icon} size={small ? 12 : 14} />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{entry.count}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              {search && quiet ? (
                <div
                  className="sf-select-find mb-1 flex h-7 items-center gap-1.5 rounded-md bg-muted px-2 text-[12.5px]"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  <SelectSearchLine query={query} cursor={cursor} count={countLabel} placeholder={searchPlaceholder} />
                </div>
              ) : null}
              {choosingGroup ? (
                <div
                  className="sf-select-groups flex min-w-0 flex-col gap-0.5 overflow-y-auto"
                  style={{ maxHeight: `${rowHeight * 10}px` }}
                >
                  {groups.map((group) => {
                    const icon = str(groupIcons?.[group.id]);
                    return (
                      <button
                        key={group.id}
                        type="button"
                        aria-label={group.label}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => pickTab(group.id)}
                        className="sf-select-group flex min-h-11 min-w-0 items-center gap-3 rounded-md px-3 text-left text-[14px] hover:bg-muted"
                      >
                        <Glyph name={groupGlyphName(icon)} size={18} />
                        <span className="min-w-0 flex-1 truncate">{group.label}</span>
                        <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{group.count}</span>
                        <Glyph name="chev-r" size={14} className="shrink-0 text-muted-foreground" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  {tabbed && compact && tab !== null ? (
                    <button
                      type="button"
                      aria-label="Back to providers"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickTab(undefined)}
                      className="sf-select-back mb-1 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium hover:bg-muted"
                    >
                      <Glyph name="back" size={16} />
                      <span className="min-w-0 flex-1 truncate">
                        {groups.find((group) => group.id === tab)?.label ?? tab}
                      </span>
                    </button>
                  ) : null}
                  <div
                    ref={rowsRef}
                    className={cn(
                      "sf-select-rows relative flex min-w-0 flex-col overflow-y-auto",
                      tabbed && !compact && "min-w-64",
                    )}
                    style={{ maxHeight: `${rowHeight * 10}px` }}
                  >
                    {visible.length === 0 ? (
                      <div className="sf-select-empty px-2 py-1.5 text-muted-foreground">{emptyText}</div>
                    ) : (
                      rows
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

export type ButtonsVariant = "joined" | "split" | "toolbar";

const buttonPartKind = (part: ReactNode): string | undefined =>
  isValidElement<{ readonly node?: DspNode }>(part) ? part.props.node?.k : undefined;

export function Buttons({ node, children }: { readonly node: DspNode; readonly children?: ReactNode }): ReactNode {
  const { p } = node;
  const variant: ButtonsVariant =
    p["variant"] === "split" ? "split" : p["variant"] === "toolbar" ? "toolbar" : "joined";
  const small = p["size"] === "sm";
  const label = nonEmpty(p["label"]) ?? nonEmpty(p["aria"]);
  const allPrimary =
    variant === "split" &&
    node.c.length === 2 &&
    node.c.every((child) => (child.k === "menu" ? child.p["trigger"] === "primary" : child.p["variant"] === "primary"));
  const role = variant === "toolbar" ? "toolbar" : "group";

  const className =
    variant === "toolbar"
      ? cn(
          "sf sf-buttons inline-flex min-w-0 shrink-0 items-center gap-1 self-start rounded-[10px] bg-foreground/5 p-[3px]",
          small ? "[&_button]:h-[22px] [&_button]:min-w-[22px]" : "[&_button]:h-[26px] [&_button]:min-w-[26px]",
          "[&_button]:justify-center [&_button]:rounded-md [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-1 [&_button]:text-muted-foreground [&_button]:shadow-none",
          "[&_button]:hover:bg-muted [&_button]:hover:text-foreground",
          "[&_button[aria-pressed='true']]:bg-primary/15 [&_button[aria-pressed='true']]:text-primary",
        )
      : cn(
          "sf sf-buttons inline-flex min-w-0 shrink-0 items-stretch self-start overflow-hidden border",
          allPrimary ? "rounded-full border-primary bg-primary text-primary-foreground" : "rounded-lg border-border",
          small ? "[&_button]:h-[22px] [&_button]:text-xs" : "[&_button]:h-7 [&_button]:text-[12.5px]",
          "[&_button]:rounded-none [&_button]:border-0 [&_button]:shadow-none",
          allPrimary
            ? "[&_button]:bg-transparent [&_button]:text-primary-foreground"
            : "[&_button[aria-pressed='true']]:bg-primary/10 [&_button[data-variant='danger']]:bg-destructive/10",
        );

  const parts = Children.toArray(children);
  const last = parts.length - 1;
  let lastButton = -1;
  for (let index = 0; index < parts.length; index++) {
    const kind = buttonPartKind(parts[index]);
    if (kind === "button" || kind === "menu") lastButton = index;
  }
  const splitSize = small ? "[&>*]:w-[22px]" : "[&>*]:w-7";
  const lastColor = allPrimary
    ? "[&>*]:text-primary-foreground [&>*_button]:text-primary-foreground"
    : "[&>*]:text-muted-foreground [&>*_button]:text-muted-foreground";
  const lastPart = cn(
    splitSize,
    "[&>*]:justify-center [&>*]:px-0",
    lastColor,
    "[&>*_button]:w-full [&>*_button]:justify-center [&>*_button]:px-0",
  );
  const lastDirectButton = cn(
    splitSize,
    allPrimary ? "[&>*]:text-primary-foreground" : "[&>*]:text-muted-foreground",
    "[&>*]:justify-center [&>*]:px-0",
  );

  return (
    <div
      data-id={node.id}
      data-variant={variant}
      data-size={small ? "sm" : "md"}
      role={role}
      aria-label={label}
      title={str(p["title"])}
      className={className}
    >
      {variant === "toolbar"
        ? children
        : parts.map((part, index) => (
            <div
              key={index}
              style={{ display: "contents" }}
              className={cn(
                "[&>.contents]:flex [&>.contents]:items-stretch",
                index !== 0 &&
                  (allPrimary
                    ? "[&>*]:border-l [&>*]:border-primary-foreground/30"
                    : "[&>*]:border-l [&>*]:border-border"),
                variant === "split" && index === last && lastPart,
                variant === "split" && index === lastButton && index !== last && lastDirectButton,
              )}
            >
              {part}
            </div>
          ))}
    </div>
  );
}
