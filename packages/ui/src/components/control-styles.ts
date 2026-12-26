import { cva } from "class-variance-authority";
import { cn } from "../lib/cn.ts";

export const buttonVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium",
    "outline-none transition-[background-color,border-color,color,opacity,transform,scale] duration-(--duration-press) ease-out",
    "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
    // Disabled is dimmed with its own colours, never a fade of the whole button, which fades the label with its fill
    // (#1031): a label of at least 4.5:1 on every variant (#1496) and a ghost icon of 3:1, on every surface in both themes.
    // Loading also sets disabled, but a working button is busy, not unavailable: it keeps its colours (aria-busy).
    "active:scale-[0.97] motion-reduce:active:scale-none data-disabled:pointer-events-none",
    "[&_svg:not([data-slot=spinner])]:size-4 [&_svg]:shrink-0",
    "after:absolute after:-inset-1 coarse:after:min-h-11 coarse:after:min-w-11",
  ],
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:opacity-88 data-disabled:not-aria-busy:bg-selected data-disabled:not-aria-busy:text-foreground/70",
        secondary:
          "border border-border bg-raised text-foreground hover:bg-selected data-disabled:not-aria-busy:bg-transparent data-disabled:not-aria-busy:text-disabled-ink",
        ghost:
          "text-foreground/85 hover:bg-hover hover:text-foreground data-disabled:not-aria-busy:text-disabled-ink data-disabled:not-aria-busy:[&_svg]:text-disabled-glyph",
        destructive:
          "bg-destructive text-destructive-foreground hover:opacity-88 data-disabled:not-aria-busy:bg-selected data-disabled:not-aria-busy:text-foreground/70",
      },
      size: {
        sm: "h-(--control-sm) px-2.5 text-sm",
        md: "h-(--control) px-3 text-base",
        lg: "h-(--control-lg) px-4 text-base",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export const badgeVariants = cva(
  "inline-flex h-5 shrink-0 items-center gap-1 rounded-xs px-1.5 text-2xs font-semibold whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-selected text-muted-foreground",
        working: "bg-status-working/15 text-status-working-text",
        blocked: "bg-status-blocked/15 text-status-blocked-text",
        done: "bg-status-done/15 text-status-done-text",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export const inputClass = cn(
  "h-(--control) w-full min-w-0 rounded-md border border-input bg-surface px-2.5 text-base text-foreground",
  "placeholder:text-muted-foreground outline-none transition-[border-color,box-shadow] duration-(--duration-color)",
  "hover:border-ring/60 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring/40",
  "data-disabled:border-border data-disabled:bg-muted data-disabled:text-muted-foreground data-disabled:hover:border-border",
  "aria-invalid:border-destructive",
);

/** A compact label kept visible over a field where Field's full label would crowd the surface (a bar, a row, a strip). */
export const fieldLabelClass = "text-xs font-medium text-muted-foreground";

/** A group's heading under a section's: small capitals set a step below the body, so the steps stay 1.25x apart (#1578). */
export const groupHeadingClass = "text-2xs font-semibold tracking-wide text-muted-foreground uppercase";
