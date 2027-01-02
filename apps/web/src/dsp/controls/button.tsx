import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode, DspProps } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { Glyph } from "../icons.tsx";
import { keyChordLabel } from "../input/key-label.ts";
import { isDisabled, nonEmpty, object, str, strings } from "../props.ts";
import { Spinner } from "../step-glyph.tsx";
import { sendAction } from "../acting.tsx";

function buttonKeyLabels(keys: unknown): readonly string[] {
  return strings(keys).map((key) => keyChordLabel([key]) ?? key);
}

/** A button's tooltip: the disabled reason, else `title`, else its label and keycaps (`Save  R`). */
export function buttonTooltip(p: DspProps, keyLabels: readonly string[]): string | undefined {
  const reason = nonEmpty(p["disabled"]);
  if (reason !== undefined) return reason;
  const title = str(p["title"]);
  if (title !== undefined) return title;
  return keyLabels.length === 0 ? undefined : `${str(p["text"]) ?? ""}  ${keyLabels.join("+")}`;
}

export function Button({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const surface = useSurface();
  const text = str(p["text"]) ?? "";
  const disabled = isDisabled(p);
  const busy = p["busy"] === true;
  const inert = disabled || busy;
  const on = p["on"] === true;
  const icon = nonEmpty(p["icon"]);
  const variant = p["variant"] === "primary" ? "primary" : "default";
  const keyLabels = buttonKeyLabels(p["keys"]);
  const title = buttonTooltip(p, keyLabels);
  const actions = object(p["actions"]);
  const clickAct = str(actions?.["click"]) ?? "click";
  const dblclickAct = str(actions?.["dblclick"]);
  const ariaLabel = text !== "" ? str(p["aria"]) : (str(p["aria"]) ?? title ?? clickAct);
  return (
    <button
      type="button"
      data-variant={variant}
      disabled={inert}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      aria-pressed={on || undefined}
      aria-label={ariaLabel}
      title={title}
      onClick={(event) => {
        if (inert || surface === null) return;
        sendAction(surface, node, clickAct, event);
      }}
      onDoubleClick={(event) => {
        if (inert || surface === null || dblclickAct === undefined) return;
        sendAction(surface, node, dblclickAct, event);
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-50",
        variant === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
        on && (variant === "primary" ? "ring-2 ring-primary/40" : "bg-primary/15 text-primary ring-1 ring-primary/40"),
      )}
    >
      {busy ? <Spinner /> : icon === undefined ? null : <Glyph name={icon} />}
      {text}
      {keyLabels.length === 0 ? null : (
        <span
          aria-hidden="true"
          className="sf-kbd kbds inline-flex items-center gap-0.5 text-[11.5px] font-normal opacity-60"
        >
          {keyLabels.map((label, index) => (
            <kbd key={index} className="kbd">
              {label}
            </kbd>
          ))}
        </span>
      )}
    </button>
  );
}
