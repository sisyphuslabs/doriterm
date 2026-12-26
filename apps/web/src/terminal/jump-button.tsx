import { cn } from "@doriface/ui";
import { ArrowDown } from "lucide-react";
import type { CSSProperties } from "react";

/** The round button that floats over a scroller's bottom right while it is away from its end, with a dot for new output. */
export function JumpButton({
  unread,
  className,
  style,
  onJump,
  refocus,
}: {
  readonly unread: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly onJump: () => void;
  /** Gives the terminal the keyboard back once a press from the keyboard, which had focused the button, removes it. */
  readonly refocus: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={unread ? "Jump to bottom, new output below" : "Jump to bottom"}
      title="Jump to bottom"
      data-jump-to-bottom
      data-unread={unread ? "" : undefined}
      className={cn(
        // z-1: over the terminal's scroller, which is painted above the pane's other content (styles.css, #3682).
        "absolute z-1 grid size-8 place-items-center rounded-full pointer-coarse:size-11 border border-border bg-popover text-popover-foreground shadow-overlay",
        // It floats over text: every state keeps an opaque fill, and pressed lays the tint over it.
        "outline-none hover:bg-raised active:bg-raised active:bg-[linear-gradient(var(--selected),var(--selected))]",
        "focus-visible:outline-2 focus-visible:outline-ring",
        "transition-opacity duration-(--duration-micro) ease-out starting:opacity-0 motion-reduce:transition-none",
        className,
      )}
      style={style}
      // The terminal keeps the keyboard: a click here is not a reason to leave it.
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        onJump();
        // A tap never took the focus, so a phone's soft keyboard stays down.
        if (document.activeElement === event.currentTarget) refocus();
      }}
    >
      <ArrowDown aria-hidden className="size-4" />
      {unread ? (
        <span data-unread-dot aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary" />
      ) : null}
    </button>
  );
}
