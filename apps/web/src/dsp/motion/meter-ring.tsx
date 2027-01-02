import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { partRole, TONES, TOKEN_TEXT } from "../spans.tsx";
import { type MeterMark, type MeterSize, type PlacedPart, ringMark } from "./meter-parts.ts";

/** A meter as a ring. */
export function MeterRing({
  placed,
  marks,
  size,
  textClass,
}: {
  readonly placed: readonly PlacedPart[];
  readonly marks: readonly MeterMark[];
  readonly size: MeterSize;
  readonly textClass: string;
}): ReactNode {
  const ringSize = size === "lg" ? "size-6" : size === "md" ? "size-4" : "size-3";
  const ringStroke = size === "lg" ? 1.4 : size === "md" ? 2 : 2.6;
  return (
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
}
