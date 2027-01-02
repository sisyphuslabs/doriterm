import { cn } from "@doriface/ui";
import type { ReactNode, RefObject } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { str } from "../props.ts";

export function MenuTrigger({
  p,
  open,
  triggerRef,
  onToggle,
}: {
  readonly p: DspNode["p"];
  readonly open: boolean;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly onToggle: () => void;
}): ReactNode {
  const text = str(p["text"]);
  const icon = str(p["icon"]);
  const title = str(p["title"]);
  const triggerVariant = p["trigger"] === "quiet" || p["trigger"] === "primary" ? p["trigger"] : "default";
  const size = p["size"] === "sm" ? "sm" : "md";
  const caret = p["caret"] === true;
  const disabledReason = typeof p["disabled"] === "string" ? p["disabled"] : undefined;
  const disabled = p["disabled"] === true || disabledReason !== undefined;
  const iconOnly = text === undefined;
  return (
    <button
      ref={triggerRef}
      type="button"
      tabIndex={-1}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={iconOnly ? (title ?? "Menu") : undefined}
      aria-disabled={disabled || undefined}
      title={disabledReason ?? title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium transition-colors duration-150 motion-reduce:transition-none",
        size === "sm" ? "h-[22px] px-2 text-xs" : "h-7 px-2.5 text-[12.5px]",
        iconOnly && (size === "sm" ? "w-[22px] justify-center px-0" : "w-7 justify-center px-0"),
        triggerVariant === "default" && "border border-border bg-card text-foreground hover:bg-muted",
        triggerVariant === "quiet" && "text-muted-foreground hover:bg-muted hover:text-foreground",
        triggerVariant === "primary" && "bg-primary text-primary-foreground hover:bg-primary/90",
        disabled ? "cursor-default opacity-50" : "cursor-pointer",
      )}
    >
      {icon === undefined ? (
        iconOnly ? (
          <Glyph name="more" size={size === "sm" ? 12 : 14} />
        ) : null
      ) : (
        <Glyph name={icon} size={size === "sm" ? 12 : 14} />
      )}
      {text === undefined ? null : <span className="truncate">{text}</span>}
      {caret ? (
        <Glyph
          name="chev"
          size={12}
          className={cn(
            "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      ) : null}
    </button>
  );
}
