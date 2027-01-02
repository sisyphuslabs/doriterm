import { cn, type Waiting, waitingProps } from "@doriface/ui";
import { Plus } from "lucide-react";

/**
 * herdr-app's row under a machine with no spaces yet: starts the first one there. It is a ghost Button's inks, so its
 * disabled state dims with them, never a fade over its label (#1243).
 */
export function NewSpaceThere({
  waiting,
  onClick,
}: {
  readonly waiting: Waiting | null;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      {...waitingProps(waiting)}
      onClick={onClick}
      className={cn(
        "flex h-(--row) min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm text-foreground/85 outline-none",
        "not-data-disabled:hover:bg-hover not-data-disabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        "data-disabled:text-disabled-ink data-disabled:[&_svg]:text-disabled-glyph",
      )}
    >
      <Plus aria-hidden className="size-4 shrink-0" />
      <span className="truncate">New space there</span>
    </button>
  );
}
