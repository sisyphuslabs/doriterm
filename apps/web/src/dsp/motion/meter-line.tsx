import { cn } from "@doriface/ui";
import type { MouseEvent, ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { partRole, TONE_FILL, TONES, TOKEN_BG } from "../spans.tsx";
import { HATCH, type MeterMark, type MeterSize, type PlacedPart, gapMask, maskStyle } from "./meter-parts.ts";
import type { CssStyle } from "./tone.ts";

/** A mark on the line: an icon in a gap of it, or a stroke across it. */
function LineMark({
  mark,
  onAct,
}: {
  readonly mark: MeterMark;
  readonly onAct: ((act: string) => void) | undefined;
}): ReactNode {
  const act = mark.act;
  const shared = {
    role: act === undefined ? undefined : "button",
    title: mark.title === "" ? undefined : mark.title,
    onClick:
      act === undefined
        ? undefined
        : (event: MouseEvent<HTMLDivElement>): void => {
            event.stopPropagation();
            onAct?.(act);
          },
    style: { left: `${mark.at * 100}%` },
  };
  if (mark.icon === undefined)
    return (
      <div
        {...shared}
        className={cn(
          "absolute top-[-3px] bottom-[-3px] -ml-px w-0.5 rounded-sm",
          act !== undefined && "cursor-pointer",
          TONE_FILL[mark.tone] ?? "bg-muted-foreground",
        )}
      />
    );
  return (
    <div
      {...shared}
      className={cn(
        "absolute top-0 bottom-0 w-px",
        act !== undefined && "cursor-pointer",
        TONES[mark.tone] ?? "text-muted-foreground",
      )}
    >
      <Glyph name={mark.icon} size={11} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
    </div>
  );
}

/** A meter as a line. */
export function MeterLine({
  placed,
  marks,
  size,
  unknown,
  fillClass,
  onAct,
}: {
  readonly placed: readonly PlacedPart[];
  readonly marks: readonly MeterMark[];
  readonly size: MeterSize;
  /** Nothing is known of its value: a dashed line. */
  readonly unknown: boolean;
  readonly fillClass: string;
  readonly onAct: ((act: string) => void) | undefined;
}): ReactNode {
  const barIcons = marks.filter((mark) => mark.icon !== undefined);
  const barTracks = barIcons.length === 0 ? undefined : gapMask(barIcons, 0, 1);
  return (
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
          placed.length === 1
            ? "rounded-full"
            : index === 0
              ? "rounded-l-full"
              : index === placed.length - 1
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
      {marks.map((mark, index) => (
        <LineMark key={index} mark={mark} onAct={onAct} />
      ))}
    </div>
  );
}
