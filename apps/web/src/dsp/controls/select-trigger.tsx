import { cn } from "@doriface/ui";
import type { ReactNode, RefObject } from "react";
import { Glyph, hasGlyph } from "../icons.tsx";

/** The button of a select: what is chosen, or the search line while the person searches in it. */
export function SelectTrigger({
  triggerRef,
  open,
  controls,
  name,
  title,
  disabled,
  quiet,
  small,
  label,
  text,
  icon,
  placeholder,
  searchLine,
  onToggle,
}: {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  /** The id of the list while it is drawn. */
  readonly controls: string | undefined;
  readonly name: string | undefined;
  readonly title: string | undefined;
  readonly disabled: boolean;
  readonly quiet: boolean;
  readonly small: boolean;
  readonly label: string;
  readonly text: string | undefined;
  readonly icon: string | undefined;
  readonly placeholder: string;
  readonly searchLine: ReactNode;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <button
      ref={triggerRef}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={name}
      aria-disabled={disabled || undefined}
      title={title}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      className={cn(
        "sf-select-btn inline-flex min-w-0 max-w-full items-center gap-1.5 text-left font-sans transition-colors duration-150 motion-reduce:transition-none",
        quiet
          ? cn(
              "rounded-md text-[12.5px] font-medium text-foreground",
              small ? "h-[22px] px-1.5" : "h-7 px-2",
              open ? "bg-muted" : "hover:bg-muted",
            )
          : cn(
              "rounded-lg border bg-card text-[13px]",
              small ? "h-[26px] px-2" : "h-[30px] px-2.5",
              open ? "border-primary/60 ring-[3px] ring-primary/15" : "border-border hover:border-muted-foreground/40",
            ),
        searchLine !== undefined && "searching",
        text === undefined && "empty",
        disabled ? "cursor-default opacity-45" : "cursor-pointer",
      )}
    >
      {searchLine !== undefined ? (
        searchLine
      ) : (
        <>
          {icon !== undefined && hasGlyph(icon) ? (
            <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
              <Glyph name={icon} size={small ? 12 : 14} />
            </span>
          ) : null}
          {label === "" ? null : <span className="sf-select-label shrink-0 text-muted-foreground">{label}</span>}
          <span
            className={cn(
              "sf-select-v v min-w-0 truncate",
              text === undefined
                ? "ph text-muted-foreground"
                : quiet
                  ? "font-medium text-foreground"
                  : "text-foreground",
            )}
          >
            {text ?? placeholder}
          </span>
          <Glyph name="chev" size={12} className="sf-select-chev shrink-0 text-muted-foreground" />
        </>
      )}
    </button>
  );
}
