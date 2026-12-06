import { cn, Spinner, useShownAfter } from "@doriface/ui";

/**
 * A wait that says what it waits for, quietly: nothing while the wait is under a second, then its line and a spinner,
 * kept at least half a second so they never blink (#2768). It is a status from the start, so assistive tech hears the
 * label at once, and the parent places the whole state where the content would otherwise be. A parent whose content is
 * already there under it (a pane's terminal) keeps it mounted and passes `busy`, so the half-second hold can run past
 * the end of the wait; one that swaps it for the content mounts it only while waiting.
 */
export function QuietBusy({
  label,
  text,
  className,
  busy = true,
  surface = "chrome",
}: {
  label: string;
  text: string;
  className?: string;
  busy?: boolean;
  /** Terminal canvases can be dark while the app chrome is light, so terminal overlays pair `--term-fg` with `--term-bg`. */
  surface?: "chrome" | "terminal";
}) {
  const shown = useShownAfter(busy);
  if (!busy && !shown) return null;
  const terminal = surface === "terminal";
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "pointer-events-none flex items-center justify-center",
        terminal ? "text-term-fg" : "gap-2 text-xs text-muted-foreground",
        className,
      )}
    >
      {shown ? (
        terminal ? (
          <span
            data-slot="terminal-opening-pill"
            className={cn(
              "inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-sm font-medium tracking-[-0.01em]",
              "border border-[color-mix(in_oklab,var(--term-fg)_16%,transparent)]",
              "bg-[color-mix(in_oklab,var(--term-fg)_8%,var(--term-bg))]",
              "text-[color-mix(in_oklab,var(--term-fg)_92%,var(--term-bg))]",
            )}
          >
            <Spinner className="size-3.5 text-term-fg" />
            <span>{text}</span>
          </span>
        ) : (
          <>
            <Spinner />
            <span>{text}</span>
          </>
        )
      ) : null}
    </div>
  );
}
