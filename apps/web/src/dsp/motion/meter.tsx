import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { num, object, str } from "../props.ts";
import { records, Spans, spansText, TONE_FILL, TONES } from "../spans.tsx";
import { MeterBlocks } from "./meter-blocks.tsx";
import { MeterLine } from "./meter-line.tsx";
import {
  type MeterPart,
  type PlacedPart,
  clampParts,
  meterSize,
  meterSteps,
  meterStyle,
  meterTip,
  parseMarks,
} from "./meter-parts.ts";
import { MeterRing } from "./meter-ring.tsx";
import { WaveBars } from "./meter-waves.tsx";
import { useReducedMotion } from "./reduced-motion.ts";
import { type CssStyle, clamp01 } from "./tone.ts";
import { useMeterGrow } from "./use-meter-grow.ts";

export function MeterBar({
  meter,
  onAct,
}: {
  readonly meter: Record<string, unknown>;
  readonly onAct?: ((act: string) => void) | undefined;
}): ReactNode {
  const rootRef = useMeterGrow();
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

  const placed: PlacedPart[] = [];
  let cursor = 0;
  for (const part of drawnParts) {
    placed.push({ part, start: cursor });
    cursor += part.value;
  }

  const shape =
    style === "ring" ? (
      <MeterRing placed={placed} marks={marks} size={size} textClass={textClass} />
    ) : style === "blocks" ? (
      <MeterBlocks parts={drawnParts} steps={steps} size={size} fillClass={fillClass} />
    ) : style === "wave" ? (
      <WaveBars
        size={size}
        level={hasParts ? clamp01(partsTotal) : value === undefined ? 0 : clamp01(value)}
        reduced={reduced}
        colorClass={textClass}
      />
    ) : (
      <MeterLine placed={placed} marks={marks} size={size} unknown={unknown} fillClass={fillClass} onAct={onAct} />
    );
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
