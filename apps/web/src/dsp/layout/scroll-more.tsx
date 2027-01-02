import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import type { Metrics } from "./scroll-metrics.ts";
import { type Noun, nounLabel } from "./sizes.ts";

/** How much lies below the view; a press goes one page down. */
export function MoreBelow({
  metrics,
  noun,
  onPress,
}: {
  readonly metrics: Metrics;
  readonly noun: Noun | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const chipUnit = noun === undefined ? undefined : metrics.belowCount === 1 ? noun.one : noun.many;
  const chipLabel = metrics.partial ? "More" : nounLabel(metrics.belowCount, "more", noun);
  return (
    <button
      type="button"
      aria-label={`${chipLabel}, scroll down`}
      onClick={onPress}
      className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1 rounded-full border border-border bg-card/85 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm transition duration-150 motion-reduce:transition-none"
    >
      {metrics.partial ? (
        <span>More</span>
      ) : (
        <>
          <span className="font-mono tabular-nums">{metrics.belowCount}</span>
          <span>{chipUnit === undefined ? "more" : `more ${chipUnit}`}</span>
        </>
      )}
      <Glyph name="arrow-down" size={11} />
    </button>
  );
}

/** Back to the end, with how much came while the person was away from it. */
export function JumpToEnd({
  unseen,
  noun,
  onPress,
}: {
  readonly unseen: number;
  readonly noun: Noun | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const pillUnit = noun === undefined ? undefined : unseen === 1 ? noun.one : noun.many;
  const pillWords = pillUnit === undefined ? "new" : `new ${pillUnit}`;
  const pillLabel = unseen === 0 ? "Jump to latest" : `${nounLabel(unseen, "new", noun)}, jump to latest`;
  return (
    <button
      type="button"
      aria-label={pillLabel}
      onClick={onPress}
      className={cn(
        "sf-scroll-jump absolute bottom-2 right-2 z-20 inline-flex items-center justify-center gap-1 rounded-full border border-border bg-primary text-primary-foreground shadow-sm transition duration-150 motion-reduce:transition-none",
        unseen === 0 ? "size-7" : "px-2.5 py-1 text-[11px] font-medium",
      )}
    >
      <Glyph name="arrow-down" size={12} />
      {unseen === 0 ? null : (
        <>
          <span className="font-mono tabular-nums">{unseen}</span>
          <span>{pillWords}</span>
        </>
      )}
    </button>
  );
}
