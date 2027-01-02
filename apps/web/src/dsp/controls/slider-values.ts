import type { DspProps } from "../document.ts";
import { num, object, str } from "../props.ts";
import { disabledState } from "./disabled.ts";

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

export function sliderWidestChars(spec: SliderSpec): number {
  const middle = snapSliderValue((spec.min + spec.max) / 2, spec.min, spec.max, spec.step, spec.decimals);
  const widest = Math.max(
    ...[spec.min, spec.max, middle].map(
      (value) => Array.from(formatSliderValue(value, spec.decimals, spec.format, spec.unit)).length,
    ),
  );
  return spec.range ? widest * 2 + 3 : widest;
}

export function sameSliderValues(first: readonly [number, number], second: readonly [number, number]): boolean {
  return first[0] === second[0] && first[1] === second[1];
}

export function sliderEventValue(
  range: boolean,
  values: readonly [number, number],
): number | readonly [number, number] {
  return range ? [values[0], values[1]] : values[0];
}
