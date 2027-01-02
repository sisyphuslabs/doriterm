import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";

export function Ring(): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}

export function StepButton({
  dir,
  disabled,
  onClick,
}: {
  readonly dir: "prev" | "next";
  readonly disabled: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={dir === "prev" ? "Previous page" : "Next page"}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-150 motion-reduce:transition-none",
        disabled
          ? "cursor-default text-dim"
          : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Glyph name={dir === "prev" ? "back" : "chev-r"} size={14} />
    </button>
  );
}
