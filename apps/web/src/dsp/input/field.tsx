import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { Spans, spansText } from "../spans.tsx";
import { type FieldStatus, fieldStatus, fieldVariant, gridLabelWidth, type NoteTone } from "./field-props.ts";

const noteTone = (tone: NoteTone): string =>
  tone === "error" ? "text-destructive" : tone === "warning" ? "text-brand" : "text-muted-foreground";

function toneIcon(tone: NoteTone): ReactNode {
  return (
    <span className={cn("sf-field-ic inline-flex shrink-0", noteTone(tone))} aria-hidden="true">
      <Glyph name="warn" size={12} />
    </span>
  );
}

function RequiredMark(): ReactNode {
  return (
    <span className="sf-field-req ml-0.5 text-destructive" title="Required">
      *
    </span>
  );
}

const FIELD_INPUT_LOOK =
  "[&_.sf-field-ctl_.sf-input]:h-7 [&_.sf-field-ctl_.sf-input]:rounded-lg [&_.sf-field-ctl_.sf-input]:border [&_.sf-field-ctl_.sf-input]:border-border [&_.sf-field-ctl_.sf-input]:bg-card";
const FIELD_INPUT_GROW = "[&_.sf-field-ctl_.sf-input]:flex-1 [&_.sf-field-ctl_.sf-input]:basis-[140px]";

/** The error, warning or hint under a field; `icon` marks an error or a warning that nothing else marks. */
function FieldNote({
  id,
  note: { tone, value },
  icon,
}: {
  readonly id: string;
  readonly note: NonNullable<FieldStatus["note"]>;
  readonly icon: boolean;
}): ReactNode {
  return (
    <div
      id={id}
      role={tone === "muted" ? undefined : "alert"}
      className={cn("sf-field-note flex items-start gap-1 text-xs", noteTone(tone))}
    >
      {tone !== "muted" && icon ? toneIcon(tone) : null}
      <span className="sf-field-msg min-w-0 break-words">
        <Spans value={value} />
      </span>
    </div>
  );
}

export function Field({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  const variant = fieldVariant(p["variant"]);
  const status = fieldStatus(p);
  const required = p["required"] === true;
  const labelPresent = spansText(p["label"]) !== "";
  const labelId = `${node.id}-label`;
  const noteId = `${node.id}-note`;
  const labelNode = labelPresent ? (
    <span className="sf-field-t">
      <Spans value={p["label"]} />
    </span>
  ) : null;
  const stateClass = cn(
    status.tone === "error" && "bad",
    status.tone === "warning" && "warn",
    required && "req",
    !labelPresent && "nolbl",
    status.note === undefined && "nonote",
    status.tone === "error" && "[&_.sf-field-ctl>*]:ring-1 [&_.sf-field-ctl>*]:ring-destructive",
    status.tone === "warning" && "[&_.sf-field-ctl>*]:ring-1 [&_.sf-field-ctl>*]:ring-brand",
  );
  const rootProps = {
    role: "group",
    "aria-labelledby": labelPresent ? labelId : undefined,
    "aria-describedby": status.note === undefined ? undefined : noteId,
    "data-id": node.id,
    "data-variant": variant,
  } as const;

  if (variant === "row") {
    return (
      <div
        {...rootProps}
        className={cn(
          "sf-field sf-field-row grid min-h-[52px] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-6 border-t border-border py-2.5 first:border-t-0",
          FIELD_INPUT_LOOK,
          "[&_.sf-field-ctl_.sf-input]:w-[180px] [&_.sf-field-ctl_.sf-input]:flex-none",
          stateClass,
        )}
      >
        <div className="flex min-w-0 flex-col gap-1">
          {labelPresent ? (
            <div id={labelId} className="sf-field-lbl flex items-center gap-1 text-[13px] font-medium text-foreground">
              {status.tone === undefined ? null : toneIcon(status.tone)}
              {labelNode}
              {required ? <RequiredMark /> : null}
            </div>
          ) : null}
          {status.note === undefined ? null : <FieldNote id={noteId} note={status.note} icon={!labelPresent} />}
        </div>
        <div className="sf-field-ctl flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>
      </div>
    );
  }

  const note = status.note === undefined ? null : <FieldNote id={noteId} note={status.note} icon />;

  if (variant === "grid") {
    return (
      <div
        {...rootProps}
        style={{ gridTemplateColumns: `${gridLabelWidth(p["labelWidth"])} minmax(0, 1fr)` }}
        className={cn(
          "sf-field grid min-w-0 items-start gap-x-3.5 gap-y-1",
          FIELD_INPUT_LOOK,
          FIELD_INPUT_GROW,
          stateClass,
        )}
      >
        <div
          id={labelPresent ? labelId : undefined}
          className="sf-field-lbl flex min-h-7 items-center justify-end gap-1 text-right text-[13px] text-muted-foreground"
        >
          {labelNode}
          {labelPresent && required ? <RequiredMark /> : null}
        </div>
        <div className="sf-field-ctl flex min-h-7 min-w-0 flex-wrap items-center gap-2">{children}</div>
        {note === null ? null : <div className="col-start-2">{note}</div>}
      </div>
    );
  }

  return (
    <div
      {...rootProps}
      className={cn("sf-field flex min-w-0 flex-col gap-1.5", FIELD_INPUT_LOOK, FIELD_INPUT_GROW, stateClass)}
    >
      {labelPresent ? (
        <div id={labelId} className="sf-field-lbl flex items-center gap-1 text-[12.5px] font-medium text-foreground">
          {labelNode}
          {required ? <RequiredMark /> : null}
        </div>
      ) : null}
      <div className="sf-field-ctl flex min-w-0 flex-wrap items-center gap-2">{children}</div>
      {note}
    </div>
  );
}
