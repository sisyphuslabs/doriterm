import { cn } from "@doriface/ui";
import { useEffect, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { Spans, spansText } from "../spans.tsx";
import { str } from "../props.ts";
import type { EmptyVariant } from "./sizes.ts";
import { commonStyle, clips } from "./box.ts";

export function Empty({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  const variant: EmptyVariant = p["variant"] === "inline" ? "inline" : p["variant"] === "drop" ? "drop" : "center";
  const tone = str(p["tone"]);
  const flagged = tone === "error" || tone === "warning";
  const iconProp = str(p["icon"]);
  const fallback = flagged ? "warn" : variant === "inline" ? "info" : variant === "drop" ? "file-plus" : "inbox";
  const icon = iconProp ?? fallback;
  const hasTitle = spansText(p["title"]) !== "";
  const hasText = spansText(p["text"]) !== "";
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    setArrived(true);
  }, []);

  const iconTone = tone === "error" ? "text-destructive" : tone === "warning" ? "text-brand" : "text-muted-foreground";
  const wellTone = tone === "error" ? "bg-destructive/10" : tone === "warning" ? "bg-brand/10" : "bg-muted";
  const glyph = icon === "" ? null : <Glyph name={icon} size={variant === "inline" ? 15 : 20} className={iconTone} />;
  const copy =
    hasTitle || hasText ? (
      <div
        className={cn(
          "min-w-0",
          variant === "inline" ? "flex flex-1 items-baseline gap-2" : "flex flex-col items-center gap-1",
        )}
      >
        {hasTitle ? (
          <div
            className={cn(
              "text-sm font-semibold leading-snug",
              variant === "inline" && cn("text-[13px]", hasText && "shrink-0"),
            )}
          >
            <Spans value={p["title"]} />
          </div>
        ) : null}
        {hasText ? (
          <div
            className={cn(
              "text-[13px] text-muted-foreground",
              variant === "inline" ? "min-w-0 truncate" : "max-w-prose",
            )}
          >
            <Spans value={p["text"]} />
          </div>
        ) : null}
      </div>
    ) : null;
  const acts =
    node.c.length === 0 ? null : (
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          variant === "inline" ? "ml-auto shrink-0 gap-1.5" : "justify-center",
        )}
      >
        {children}
      </div>
    );
  const rootClass = cn(
    "sf-empty min-w-0 transition duration-150 ease-out motion-reduce:transition-none",
    arrived ? "opacity-100" : "opacity-0 motion-reduce:opacity-100",
    variant === "center" && "flex flex-col items-center justify-center gap-2 px-4 py-6 text-center",
    variant === "inline" && cn("flex min-w-0", p["frame"] === true && "framed rounded-lg border border-border bg-card"),
    variant === "drop" &&
      cn(
        "rounded-lg border border-dashed px-4 py-5",
        p["over"] === true && "over border-primary bg-primary/5",
        tone === "error" && p["over"] !== true && "border-destructive/60",
        tone === "warning" && p["over"] !== true && "border-brand/60",
      ),
    clips(p) && "overflow-hidden",
  );

  let inner: ReactNode;
  if (variant === "inline") {
    inner = (
      <div className={cn("flex min-w-0 flex-1 items-center gap-2.5", p["frame"] === true ? "px-3 py-2" : "py-1")}>
        {glyph === null ? null : (
          <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center">
            {glyph}
          </span>
        )}
        {copy}
        {acts}
      </div>
    );
  } else {
    const iconBox =
      glyph === null ? null : variant === "center" ? (
        <span
          aria-hidden="true"
          className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-full", wellTone)}
        >
          {glyph}
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card shadow-sm",
            wellTone,
          )}
        >
          {glyph}
        </span>
      );
    inner = (
      <div className="flex min-w-0 flex-col items-center justify-center gap-2 text-center">
        {iconBox}
        {copy}
        {acts}
      </div>
    );
  }

  return (
    <div
      role="status"
      className={rootClass}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      data-tone={tone}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
    >
      {inner}
    </div>
  );
}
