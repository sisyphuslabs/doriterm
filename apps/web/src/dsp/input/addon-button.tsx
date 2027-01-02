import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { nonEmpty, str } from "../props.ts";
import { keyChordLabel } from "./key-label.ts";

export function AddonButton({
  button,
  framed,
  onAct,
}: {
  readonly button: Record<string, unknown>;
  readonly framed: boolean;
  readonly onAct: (act: string) => void;
}): ReactNode {
  const act = str(button["act"]) ?? "";
  const text = str(button["text"]);
  const icon = str(button["icon"]);
  const variant = str(button["variant"]) ?? "default";
  const busy = button["busy"] === true;
  const reason = nonEmpty(button["disabled"]);
  const disabled = button["disabled"] === true || reason !== undefined || busy;
  const keys = Array.isArray(button["keys"])
    ? button["keys"].filter((key): key is string => typeof key === "string")
    : [];
  const keyLabels = keys.map((key) => keyChordLabel([key]) ?? key);
  const hasText = text !== undefined && text !== "";
  const titleText = [text, ...keyLabels].filter((part): part is string => part !== undefined && part !== "").join(" ");
  const title = reason ?? str(button["title"]) ?? (titleText === "" ? act : titleText);
  const inset = variant === "primary" || variant === "quiet" || variant === "danger";
  return (
    <button
      type="button"
      data-act={act}
      data-variant={variant}
      disabled={disabled}
      title={title}
      aria-label={hasText ? undefined : title === "" ? act : title}
      aria-busy={busy || undefined}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        if (!disabled) onAct(act);
      }}
      className={cn(
        "sf-in-act inline-flex shrink-0 items-center gap-1 text-xs",
        !hasText && "only-ic",
        inset
          ? cn(
              "sf-in-btn my-1 self-center rounded-md px-2",
              variant === "primary" && "bg-primary text-primary-foreground",
              variant === "quiet" && "text-muted-foreground",
              variant === "danger" && "text-destructive",
              !disabled && variant === "primary" && "hover:bg-primary/90",
              !disabled && variant === "quiet" && "hover:bg-muted hover:text-foreground",
              !disabled && variant === "danger" && "hover:bg-destructive/10",
            )
          : cn(
              "sf-in-seg h-full px-1.5 text-muted-foreground",
              framed && "border-l border-border",
              !disabled && "hover:bg-muted hover:text-foreground",
            ),
        disabled && "cursor-default opacity-50",
      )}
    >
      {busy ? (
        <span
          aria-hidden="true"
          className="inline-block size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"
        />
      ) : icon === undefined ? null : (
        <Glyph name={icon} size={12} />
      )}
      {hasText ? <span className="whitespace-nowrap">{text}</span> : null}
      {keyLabels.map((label, index) => (
        <kbd
          key={index}
          aria-hidden="true"
          className="rounded border border-border px-1 font-mono text-[10px] text-muted-foreground"
        >
          {label}
        </kbd>
      ))}
    </button>
  );
}
