import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { MeterBar } from "../motion/meter.tsx";
import { type Json, num, object, str } from "../props.ts";
import { Spans, TONE_FILL, TONES } from "../spans.tsx";
import { type Truncate, truncateValue } from "./truncate.ts";

function Spark({ spark }: { readonly spark: Json }): ReactNode {
  const values = Array.isArray(spark["values"])
    ? spark["values"].filter((v): v is number => typeof v === "number")
    : [];
  const low = num(spark["min"]) ?? Math.min(...values);
  const high = num(spark["max"]) ?? Math.max(...values);
  const span = high - low === 0 ? 1 : high - low;
  const points = values
    .map(
      (value, at) => `${values.length < 2 ? 0 : (at / (values.length - 1)) * 64},${15 - ((value - low) / span) * 14}`,
    )
    .join(" ");
  return (
    <svg
      width="64"
      height="16"
      viewBox="0 0 64 16"
      role="img"
      aria-label={str(spark["title"])}
      className={TONES[str(spark["tone"]) ?? "accent"]}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function CellButton({
  button,
  onAct,
}: {
  readonly button: Json;
  readonly onAct: (act: string) => void;
}): ReactNode {
  return (
    <button
      type="button"
      disabled={button["disabled"] === true}
      onClick={(event) => {
        event.stopPropagation();
        onAct(str(button["act"]) ?? "click");
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium disabled:opacity-50",
        button["variant"] === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
      )}
    >
      {str(button["icon"]) === undefined ? null : <Glyph name={str(button["icon"])} size={12} />}
      {str(button["text"])}
    </button>
  );
}

export function CutSpans({
  value,
  truncate,
  maxChars,
}: {
  readonly value: unknown;
  readonly truncate: Truncate;
  readonly maxChars: number | undefined;
}): ReactNode {
  const shown = truncate === "end" || maxChars === undefined ? value : truncateValue(value, maxChars, truncate);
  return <Spans value={shown} />;
}

export function Cell({
  value,
  onAct,
  truncate,
  maxChars,
}: {
  readonly value: unknown;
  readonly onAct: (act: string) => void;
  readonly truncate: Truncate;
  readonly maxChars: number | undefined;
}): ReactNode {
  const cell = object(value);
  if (cell === undefined) {
    if (typeof value === "string" || Array.isArray(value)) {
      return <CutSpans value={value} truncate={truncate} maxChars={maxChars} />;
    }
    return value === undefined ? null : String(value);
  }
  const badge = object(cell["badge"]);
  const button = object(cell["button"]);
  const spark = object(cell["spark"]);
  const meter = object(cell["meter"]);
  if (badge !== undefined) {
    return (
      <span
        title={str(badge["title"])}
        className={cn("inline-block rounded-full border border-border px-2 text-xs", TONES[str(badge["tone"]) ?? ""])}
      >
        <CutSpans value={badge["text"]} truncate={truncate} maxChars={maxChars} />
      </span>
    );
  }
  if (button !== undefined) return <CellButton button={button} onAct={onAct} />;
  if (spark !== undefined) return <Spark spark={spark} />;
  if (meter !== undefined) return <MeterBar meter={meter} />;
  const dot = str(cell["dot"]);
  const icon = str(cell["icon"]);
  const markRoom =
    maxChars === undefined ? undefined : Math.max(0, maxChars - (dot === undefined && icon === undefined ? 0 : 3));
  return (
    <span title={str(cell["title"])} className="inline-flex min-w-0 items-center gap-1.5">
      {dot === undefined ? null : <span className={cn("size-1.5 shrink-0 rounded-full", TONE_FILL[dot])} />}
      {dot === undefined && icon !== undefined ? (
        <Glyph name={icon} size={12} className={TONES[str(cell["tone"]) ?? ""]} />
      ) : null}
      <span className="min-w-0 overflow-hidden">
        <CutSpans value={cell["text"]} truncate={truncate} maxChars={markRoom} />
      </span>
    </span>
  );
}
