import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";

/** The eye of a secret: whether what is typed shows. */
export function SecretEye({
  shown,
  inert,
  fieldLook,
  onToggle,
}: {
  readonly shown: boolean;
  readonly inert: boolean;
  readonly fieldLook: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-label={shown ? "Hide" : "Show"}
      aria-pressed={shown}
      title={shown ? "Hide" : "Show"}
      disabled={inert}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        "sf-in-seg sf-in-eye sf-in-act only-ic inline-flex shrink-0 items-center px-1.5 text-muted-foreground",
        fieldLook && "border-l border-border",
        !inert && "hover:bg-muted hover:text-foreground",
        inert && "cursor-default opacity-50",
      )}
    >
      <Glyph name={shown ? "eye-off" : "eye"} size={14} />
    </button>
  );
}

export function Stepper({
  disabled,
  fieldLook,
  onStep,
}: {
  readonly disabled: boolean;
  readonly fieldLook: boolean;
  readonly onStep: (act: "inc" | "dec") => void;
}): ReactNode {
  return (
    <span
      role="group"
      aria-label="Stepper"
      className={cn("sf-in-step inline-flex shrink-0 flex-col", fieldLook && "border-l border-border")}
    >
      {(["inc", "dec"] as const).map((act) => (
        <button
          key={act}
          type="button"
          data-act={act}
          aria-label={act === "inc" ? "Increment" : "Decrement"}
          disabled={disabled}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onStep(act);
          }}
          className="sf-in-stepb sf-in-act flex flex-1 items-center justify-center px-1 text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:cursor-default disabled:opacity-40"
        >
          <Glyph name={act === "inc" ? "chev-up" : "chev"} size={10} />
        </button>
      ))}
    </span>
  );
}

/** A fixed text in a well of its own, before or after what is typed. */
export function Affix({
  text,
  at,
  fieldLook,
}: {
  readonly text: string;
  readonly at: "pre" | "suf";
  readonly fieldLook: boolean;
}): ReactNode {
  return (
    <span
      className={cn(
        `sf-in-well sf-in-${at} flex shrink-0 items-center whitespace-nowrap bg-muted/70 px-2 text-muted-foreground`,
        fieldLook && (at === "pre" ? "border-r border-border" : "border-l border-border"),
      )}
    >
      {text}
    </span>
  );
}

export function ClearButton({ inert, onClear }: { readonly inert: boolean; readonly onClear: () => void }): ReactNode {
  return (
    <button
      type="button"
      data-act="clear"
      aria-label="Clear"
      title="Clear"
      disabled={inert}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onClear();
      }}
      className={cn(
        "sf-in-x sf-in-act inline-flex shrink-0 items-center px-1.5 text-muted-foreground",
        !inert && "hover:text-foreground",
        inert && "cursor-default opacity-50",
      )}
    >
      <Glyph name="x-circle" size={14} />
    </button>
  );
}
