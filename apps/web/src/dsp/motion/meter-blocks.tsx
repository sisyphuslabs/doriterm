import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { partRole, TOKEN_BG } from "../spans.tsx";
import { HATCH, type MeterPart, type MeterSize, blockCounts } from "./meter-parts.ts";

/** A meter as cells: a row of `steps` of them, or else a field. */
export function MeterBlocks({
  parts,
  steps,
  size,
  fillClass,
}: {
  readonly parts: readonly MeterPart[];
  readonly steps: number | undefined;
  readonly size: MeterSize;
  readonly fillClass: string;
}): ReactNode {
  const cellCount = steps ?? (size === "lg" ? 100 : size === "md" ? 50 : 20);
  const owners: number[] = [];
  blockCounts(parts, cellCount).forEach((count, partIndex) => {
    for (let i = 0; i < count; i += 1) owners.push(partIndex);
  });
  return (
    <div className={cn("flex flex-none", steps === undefined ? "w-[98px] flex-wrap gap-0.5" : "flex-nowrap gap-0.5")}>
      {Array.from({ length: cellCount }, (_, index) => {
        const owner = owners[index];
        const part = owner === undefined ? undefined : parts[owner];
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
}
