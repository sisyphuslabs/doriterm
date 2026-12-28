import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { Button, type ButtonProps } from "./button.tsx";
import { Tooltip } from "./tooltip.tsx";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "size"> {
  /** Names the action for assistive tech and the tooltip. Required: icon-only controls need words. */
  readonly label: string;
  readonly icon: ReactNode;
  readonly keys?: readonly string[];
  readonly size?: "sm" | "md";
  /** Pressed state for toggles, e.g. the sidebar switch. */
  readonly pressed?: boolean;
}

const SIZE = { sm: "size-(--control-sm) px-0", md: "size-(--control) px-0" } as const;
/**
 * On a coarse pointer the hit area is at least 44 px, centred on the drawn box like Switch's: Button's min-size grows
 * only right and down from the top-left, over the next control.
 */
const HIT = "after:inset-0 coarse:after:inset-[min(-0.25rem,calc(50%-1.375rem))]";
/**
 * Hover and press (DESIGN.md 6): a fine pointer's hit box is the drawn box (no halo over a neighbouring row or control),
 * the press never resizes the button, only its icon and its wash answer, and both come on at once and fade over
 * --duration-micro. The wash is the neutral selected tone, so only the neutral variants take it: a filled primary or
 * destructive button keeps its own colour under a press (#3536 review).
 */
const FEEL = cn(
  "active:scale-none duration-(--duration-micro) hover:duration-0 active:duration-0",
  "[&_svg]:transition-[scale] [&_svg]:duration-(--duration-press) [&_svg]:ease-out",
  "active:[&_svg:not([data-slot=spinner])]:scale-90 active:[&_svg]:duration-0 motion-reduce:active:[&_svg]:scale-none",
);

export function IconButton({
  label,
  icon,
  keys,
  size = "sm",
  pressed,
  className,
  variant = "ghost",
  ...props
}: IconButtonProps) {
  return (
    <Tooltip
      label={props.waiting?.looksOff === true ? `${label}: ${props.waiting.why}` : label}
      {...(keys === undefined ? {} : { keys })}
    >
      <Button
        {...props}
        variant={variant}
        aria-label={label}
        aria-pressed={pressed}
        className={cn(
          SIZE[size],
          HIT,
          FEEL,
          (variant === "ghost" || variant === "secondary") && "active:bg-selected",
          pressed === true && "bg-selected text-foreground hover:bg-selected",
          className,
        )}
      >
        {icon}
      </Button>
    </Tooltip>
  );
}
