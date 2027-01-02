import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { type SliderSpec, formatSliderValue } from "./slider-values.ts";
import type { SliderDragging } from "./use-slider-drag.ts";

function thumbName(range: boolean, label: string, thumb: 0 | 1): string | undefined {
  if (!range) return label === "" ? undefined : label;
  const side = thumb === 0 ? "minimum" : "maximum";
  return label === "" ? (thumb === 0 ? "Minimum" : "Maximum") : `${label}, ${side}`;
}

function SliderThumb({
  spec,
  side,
  name,
  value,
  position,
  held,
  still,
}: {
  readonly spec: SliderSpec;
  readonly side: "lo" | "hi";
  readonly name: string | undefined;
  readonly value: number;
  /** Its place on the rail, from 0 to 1. */
  readonly position: number;
  readonly held: boolean;
  /** No thumb is held: a new value is moved to, not jumped to. */
  readonly still: boolean;
}): ReactNode {
  const text = formatSliderValue(value, spec.decimals, spec.format, spec.unit);
  return (
    <span
      role="slider"
      aria-orientation="horizontal"
      aria-label={name}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={value}
      aria-valuetext={text}
      aria-disabled={spec.disabled}
      className={cn(
        "sf-slider-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm",
        side,
        spec.accent ? "size-4 border-[2.5px] border-primary bg-card" : "size-3.5 border border-border bg-white",
        held && (spec.accent ? "scale-[1.12]" : "scale-[1.14]"),
        still && "transition-all duration-150 motion-reduce:transition-none",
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
}

/** The rail of a slider with its thumbs, ticks and ends: all that a pointer can hold. */
export function SliderTrack({
  spec,
  label,
  drag,
}: {
  readonly spec: SliderSpec;
  readonly label: string;
  readonly drag: SliderDragging;
}): ReactNode {
  const { shown, dragging } = drag;
  const fraction = (value: number): number => {
    const span = spec.max - spec.min;
    if (!(span > 0)) return 0;
    return Math.min(Math.max((value - spec.min) / span, 0), 1);
  };
  const lowFraction = fraction(shown[0]);
  const highFraction = fraction(shown[1]);
  const fillLeft = spec.range ? lowFraction : 0;
  const fillWidth = spec.range ? highFraction - lowFraction : lowFraction;
  return (
    <div
      title={spec.reason}
      className={cn(
        "sf-slider-track group/track relative flex min-w-0 flex-1 touch-none flex-col",
        spec.disabled ? "cursor-default" : "cursor-pointer",
      )}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.release}
      onPointerCancel={drag.release}
      onLostPointerCapture={drag.release}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        ref={drag.railRef}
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
        {spec.ticks.length === 0 ? null : (
          <div className="sf-slider-ticks pointer-events-none absolute inset-0" aria-hidden="true">
            {spec.ticks.map((tick, index) => (
              <i
                key={index}
                className="sf-slider-tick absolute top-full mt-0.5 h-1 w-px -translate-x-1/2 bg-muted-foreground/50"
                style={{ left: `${tick * 100}%` }}
              />
            ))}
          </div>
        )}
        <SliderThumb
          spec={spec}
          side="lo"
          name={thumbName(spec.range, label, 0)}
          value={shown[0]}
          position={lowFraction}
          held={dragging === 0}
          still={dragging === null}
        />
        {spec.range ? (
          <SliderThumb
            spec={spec}
            side="hi"
            name={thumbName(spec.range, label, 1)}
            value={shown[1]}
            position={highFraction}
            held={dragging === 1}
            still={dragging === null}
          />
        ) : null}
      </div>
      {spec.accent ? (
        <div
          className={cn(
            "sf-slider-ends flex justify-between text-[11.5px] tabular-nums text-muted-foreground",
            spec.ticks.length === 0 ? "mt-0.5" : "mt-2",
          )}
          aria-hidden="true"
        >
          <span className="lo">{formatSliderValue(spec.min, spec.decimals, spec.format, spec.unit)}</span>
          <span className="hi">{formatSliderValue(spec.max, spec.decimals, spec.format, spec.unit)}</span>
        </div>
      ) : null}
    </div>
  );
}
