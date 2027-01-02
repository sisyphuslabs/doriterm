import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { type StackVariant, type StackError, STACK_COPY_LABEL, traceHeadline } from "./stack-frames.ts";

export function StackHead({
  error,
  variant,
  onCopy,
}: {
  readonly error: StackError;
  readonly variant: StackVariant;
  readonly onCopy: () => void;
}): ReactNode {
  const mono = variant === "mono";
  const headline = traceHeadline(error);
  const shownMessage = mono ? headline : error.message;
  return (
    <div
      data-variant={variant}
      className={cn(
        "sf-st-head flex gap-2",
        mono
          ? "items-start px-3.5 pb-1.5 pt-3"
          : variant === "split"
            ? "items-start border-b border-border px-3 py-2"
            : "items-start px-3 pb-2 pt-2.5",
      )}
    >
      {mono ? null : (
        <span aria-hidden="true" className="sf-st-ic flex h-5 shrink-0 items-center text-destructive">
          <Glyph name="x-circle" size={16} />
        </span>
      )}
      <div
        className={cn(
          "sf-st-title flex min-w-0 flex-1 flex-col gap-0.5",
          variant === "split" && "flex-row flex-wrap items-baseline gap-x-2",
        )}
      >
        {mono || error.type === "" ? null : (
          <span
            className={cn(
              "sf-st-type shrink-0 text-[13px] font-semibold leading-[18px] tracking-[-0.01em] text-destructive",
              variant === "frames" && "leading-5",
            )}
          >
            {error.type}
          </span>
        )}
        {shownMessage === "" ? null : (
          <span
            className={cn(
              "sf-st-msg min-w-0 break-words text-[13px] leading-[18px]",
              mono ? "whitespace-pre-wrap font-mono text-destructive" : "text-foreground/90",
            )}
          >
            {shownMessage}
          </span>
        )}
      </div>
      {mono ? null : (
        <button
          type="button"
          data-act="copy"
          title={STACK_COPY_LABEL}
          aria-label={STACK_COPY_LABEL}
          onClick={(event) => {
            event.stopPropagation();
            onCopy();
          }}
          className="sf-st-copy inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none"
        >
          <Glyph name="copy" size={14} />
        </button>
      )}
    </div>
  );
}
