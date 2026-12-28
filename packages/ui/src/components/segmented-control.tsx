import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { type ReactNode, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { useSegmentHighlight } from "./segment-highlight.tsx";

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onValueChange?: (value: T) => void;
  /**
   * Runs after a choice made with a mouse, leaving keyboard navigation on the selected button. A tap or a pen does not
   * run it, so a caller that moves focus to a text field does not raise a phone's keyboard over the row (#1810).
   */
  readonly onPointerPick?: () => void;
  readonly label: string;
  readonly disabled?: boolean;
  /** Tighter segments, for a row that must fit a phone at its narrowest (the palette's state row, #1454). */
  readonly compact?: boolean;
  /**
   * Equal segments over the full width, the selection a thumb that slides to the segment picked on the layout motion
   * (DESIGN.md 6): a compositor-only transform, still under Reduce Motion. For a screen's own view switch (a space's
   * Terminals · Files · Changes, Devices' List · Map), where the switch is the place the eye follows.
   */
  readonly sliding?: boolean;
  readonly className?: string;
}

/** Pointers whose pick must not move focus to a text field, which would raise an on-screen keyboard (#1810). */
const BY_HAND = new Set(["touch", "pen"]);

/** The pointer a click came from: its own `pointerType` where the browser gives one, else the last press's. */
const pickedWith = (event: MouseEvent, pressed: string): string =>
  typeof PointerEvent !== "undefined" && event instanceof PointerEvent && event.pointerType !== ""
    ? event.pointerType
    : pressed;

/** One choice among two to four peers. The selected segment is a raised tone, not an accent fill. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  onPointerPick,
  label,
  disabled = false,
  compact = false,
  sliding = false,
  className,
}: SegmentedControlProps<T>) {
  const highlight = useSegmentHighlight(value);
  // The pointer that pressed last: a tap's click can arrive as a plain MouseEvent, which does not say it was a touch.
  const pressedWith = useRef("");
  const at = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <ToggleGroup<T>
      aria-label={label}
      disabled={disabled}
      value={[value]}
      onPointerDown={(event) => {
        pressedWith.current = event.pointerType;
      }}
      onValueChange={(next, { event }) => {
        // A choice cannot be unpicked: pressing the picked one picks it again, which a caller may treat as a choice.
        onValueChange?.(next[0] ?? value);
        if (event instanceof MouseEvent && event.detail > 0 && !BY_HAND.has(pickedWith(event, pressedWith.current))) {
          onPointerPick?.();
        }
      }}
      // Never wider than where it sits: choices that cannot share one line take a second (a narrow Settings card, #2914).
      className={cn(
        "inline-flex max-w-full gap-0 rounded-md border border-border bg-chrome p-0.5 [--segment-radius:calc(var(--radius-md)-1px-0.125rem)]",
        sliding ? "relative isolate flex w-full flex-nowrap" : "isolate flex-wrap",
        className,
      )}
    >
      {sliding ? (
        <span
          aria-hidden
          data-slot="segment-thumb"
          data-at={at}
          // One segment wide, moved by whole segments: the thumb's own width is the step, so no layout is read.
          style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${at * 100}%)` }}
          className="pointer-events-none absolute inset-y-0.5 left-0.5 -z-10 rounded-(--segment-radius) bg-popover shadow-[0_0_0_1px_var(--border)] transition-transform duration-(--duration-layout) ease-(--ease-layout) motion-reduce:transition-none"
        />
      ) : null}
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className={cn(
            // Keep neighbours touching (#1530). An inset highlight must stay inside the padding box:
            // expanding it over a transparent border makes the button scrollable by a pixel.
            "inline-flex h-[calc(var(--control)-6px)] flex-1 coarse:h-(--control) items-center justify-center gap-1.5 rounded-(--segment-radius) text-sm whitespace-nowrap text-muted-foreground",
            compact ? "px-1.5 coarse:min-w-[max(var(--hit),min-content)]" : "px-3",
            "outline-none transition-colors duration-(--duration-color) hover:text-foreground",
            "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring data-pressed:text-foreground",
            sliding
              ? "border-x border-transparent first:border-l-0 last:border-r-0"
              : "relative transition-[color] data-pressed:bg-popover has-[[data-sliding]]:bg-transparent",
          )}
        >
          {!sliding &&
            highlight(option.value, "rounded-(--segment-radius) bg-popover shadow-[0_0_0_1px_var(--border)]")}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
