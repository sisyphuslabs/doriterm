import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { str } from "../props.ts";
import { disabledState } from "./disabled.ts";

export type SwitchVariant = "default" | "compact" | "segment";

export function switchWords(labels: unknown): readonly [string, string] {
  const list = Array.isArray(labels) ? labels : [];
  const word = (index: number, fallback: string): string => {
    const value = list[index];
    return typeof value === "string" ? value : fallback;
  };
  return [word(0, "Off"), word(1, "On")];
}

export function Switch({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: SwitchVariant =
    p["variant"] === "compact" ? "compact" : p["variant"] === "segment" ? "segment" : "default";
  const label = str(p["label"]) ?? "";
  const hint = str(p["hint"]) ?? "";
  const words = switchWords(p["labels"]);
  const { disabled, reason } = disabledState(p);
  const [askedOn, askOn] = useAsked<boolean>(p["on"] === true);
  const on = askedOn ?? p["on"] === true;
  const title = reason ?? str(p["title"]);

  const flip = (next: boolean): void => {
    if (surface === null || disabled || next === on) return;
    askOn(next);
    surface.send({ ev: "change", id: node.id, value: next });
  };

  const text =
    label !== "" || hint !== "" ? (
      <span className="sf-switch-text flex min-w-0 flex-col gap-0.5">
        {label === "" ? null : <span className="sf-switch-label truncate text-foreground">{label}</span>}
        {hint === "" ? null : <span className="sf-switch-hint text-xs text-muted-foreground">{hint}</span>}
      </span>
    ) : null;

  const track =
    variant === "segment" ? (
      <span className="sf-switch-seg relative inline-flex h-7 shrink-0 items-center rounded-lg bg-muted p-0.5 text-xs font-medium">
        <span
          aria-hidden="true"
          className={cn(
            "sf-switch-thumb absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-full bg-primary/15" : "translate-x-0 bg-card shadow-sm",
          )}
        />
        {[words[0], words[1]].map((word, index) => {
          const want = index === 1;
          return (
            <span
              key={index}
              onClick={(event) => {
                event.stopPropagation();
                flip(want);
              }}
              className={cn(
                "sf-switch-opt relative z-[1] inline-flex min-w-12 items-center justify-center px-2.5",
                index === 0 ? "off" : "on",
                want === on ? (want ? "text-primary" : "text-foreground") : "text-muted-foreground",
              )}
            >
              {word}
            </span>
          );
        })}
      </span>
    ) : variant === "compact" ? (
      <span
        aria-hidden="true"
        className={cn(
          "sf-switch-track relative inline-flex h-[15px] w-[26px] shrink-0 items-center rounded-full p-[1.5px] transition-colors duration-200 motion-reduce:transition-none",
          on ? "bg-primary" : "bg-muted-foreground/35",
        )}
      >
        <span
          className={cn(
            "sf-switch-knob size-3 rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-[11px]" : "translate-x-0",
          )}
        />
      </span>
    ) : (
      <span
        aria-hidden="true"
        className={cn(
          "sf-switch-track relative inline-flex h-[22px] w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 motion-reduce:transition-none",
          on ? "bg-primary" : "bg-muted-foreground/35",
        )}
      >
        <span
          className={cn(
            "sf-switch-knob size-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none",
            on ? "translate-x-[14px]" : "translate-x-0",
          )}
        />
      </span>
    );

  return (
    <div
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      aria-label={label === "" ? undefined : label}
      data-id={node.id}
      data-variant={variant}
      tabIndex={-1}
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => flip(!on)}
      className={cn(
        "sf sf-switch inline-flex min-w-0 items-center",
        variant === "default" && "text-[13px]",
        variant === "default" && (text === null ? "w-auto" : "row w-full justify-between gap-4"),
        variant === "compact" && "gap-1.5 text-[12.5px]",
        variant === "segment" && "gap-2 text-[12.5px]",
        on && "on",
        disabled && "disabled",
        disabled ? "cursor-default opacity-45" : "cursor-pointer",
      )}
    >
      {variant === "compact" ? (
        <>
          {track}
          {text}
        </>
      ) : (
        <>
          {text}
          {track}
        </>
      )}
    </div>
  );
}
