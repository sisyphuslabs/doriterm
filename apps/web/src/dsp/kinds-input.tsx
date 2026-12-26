import { cn } from "@doriface/ui";
import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DspNode, DspProps } from "./document.ts";
import { Glyph, lucideName } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { extentCss } from "./kinds-layout.tsx";
import { records, Spans, spansText } from "./spans.tsx";
import { str } from "./props.ts";

type InputVariant = "well" | "field";
type FieldVariant = "stacked" | "row" | "grid";
type FieldTone = "error" | "warning";
type NoteTone = FieldTone | "muted";

export interface FieldStatus {
  readonly tone: FieldTone | undefined;
  readonly note: { readonly tone: NoteTone; readonly value: unknown } | undefined;
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value !== "";

const KEY_SYMBOLS: Readonly<Record<string, string>> = {
  ctrl: "⌃",
  control: "⌃",
  alt: "⌥",
  option: "⌥",
  opt: "⌥",
  shift: "⇧",
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  super: "⌘",
  enter: "⏎",
  return: "⏎",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  escape: "⎋",
  esc: "⎋",
  tab: "⇥",
  space: "Space",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

const MODIFIER_RANK: Readonly<Record<string, number>> = {
  ctrl: 0,
  control: 0,
  alt: 1,
  option: 1,
  opt: 1,
  shift: 2,
  cmd: 3,
  command: 3,
  meta: 3,
  super: 3,
};

function keyParts(keys: unknown): string[] {
  if (typeof keys === "string") {
    if (keys === "") return [];
    return keys
      .split("+")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  const raw: readonly unknown[] = Array.isArray(keys) ? keys : [];
  return raw
    .filter((key): key is string => typeof key === "string")
    .map((key) => key.trim())
    .filter((key) => key !== "");
}

export function keyChordLabel(keys: unknown): string | undefined {
  const parts = keyParts(keys);
  if (parts.length === 0) return undefined;
  const named = parts.map((part) => {
    const lower = part.toLowerCase();
    return { lower, text: KEY_SYMBOLS[lower] ?? (part.length === 1 ? part.toUpperCase() : part) };
  });
  const modifiers = named
    .filter((part) => MODIFIER_RANK[part.lower] !== undefined)
    .toSorted((first, second) => (MODIFIER_RANK[first.lower] ?? 0) - (MODIFIER_RANK[second.lower] ?? 0));
  const rest = named.filter((part) => MODIFIER_RANK[part.lower] === undefined);
  return [...modifiers, ...rest].map((part) => part.text).join("");
}

export function maskSecret(text: string): string {
  return "•".repeat(text.length);
}

export function clampOffset(value: unknown, text: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) return text.length;
  let at = Math.min(Math.max(Math.trunc(value), 0), text.length);
  if (at > 0 && at < text.length) {
    const before = text.charCodeAt(at - 1);
    const here = text.charCodeAt(at);
    if (before >= 0xd800 && before <= 0xdbff && here >= 0xdc00 && here <= 0xdfff) at -= 1;
  }
  return at;
}

function hasAddons(p: DspProps): boolean {
  return (
    nonEmpty(p["icon"]) ||
    nonEmpty(p["keys"]) ||
    (Array.isArray(p["keys"]) && p["keys"].length > 0) ||
    p["clear"] === true ||
    nonEmpty(p["prefix"]) ||
    nonEmpty(p["suffix"]) ||
    nonEmpty(p["unit"]) ||
    p["stepper"] === true ||
    p["secret"] === true ||
    records(p["buttons"]).some((button) => nonEmpty(button["act"]))
  );
}

export function inputVariant(p: DspProps): InputVariant {
  const variant = p["variant"];
  if (variant === "well" || variant === "field") return variant;
  return hasAddons(p) ? "field" : "well";
}

export function inputAriaLabel(p: DspProps): string {
  const given = str(p["aria"]);
  if (given !== undefined && given !== "") return given;
  if (p["secret"] === true) return "Password";
  const placeholder = spansText(p["placeholder"]);
  return placeholder === "" ? "Search" : placeholder;
}

const fieldValuePresent = (value: unknown): boolean =>
  value === true || (typeof value === "string" ? value !== "" : Array.isArray(value) && spansText(value) !== "");

export function fieldStatus(p: DspProps): FieldStatus {
  const error = p["error"];
  if (fieldValuePresent(error)) {
    return { tone: "error", note: error === true ? undefined : { tone: "error", value: error } };
  }
  const warning = p["warning"];
  if (fieldValuePresent(warning)) {
    return { tone: "warning", note: warning === true ? undefined : { tone: "warning", value: warning } };
  }
  const hint = p["hint"];
  const shown = typeof hint === "string" ? hint !== "" : Array.isArray(hint) && spansText(hint) !== "";
  return { tone: undefined, note: shown ? { tone: "muted", value: hint } : undefined };
}

export function fieldVariant(value: unknown): FieldVariant {
  return value === "row" || value === "grid" ? value : "stacked";
}

export function gridLabelWidth(value: unknown): string {
  return extentCss(value) ?? "calc(12 * var(--sf-cw, 8px))";
}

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

function AddonButton({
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
  const reason = nonEmpty(button["disabled"]) ? button["disabled"] : undefined;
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

export function Input({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const surface = useSurface();
  const text = str(p["text"]) ?? "";
  const cursor = clampOffset(p["cursor"], text);
  const anchor = typeof p["anchor"] === "number" ? clampOffset(p["anchor"], text) : undefined;
  const promptText = spansText(p["prompt"]);
  const placeholderText = spansText(p["placeholder"]);
  const ghost = str(p["ghost"]);
  const readonly = p["readonly"] === true;
  const disabledReason = nonEmpty(p["disabled"]) ? p["disabled"] : undefined;
  const inert = p["disabled"] === true || disabledReason !== undefined;
  const variant = inputVariant(p);
  const fieldLook = variant === "field";
  const mono = p["mono"] === true;
  const secret = p["secret"] === true;
  const revealProp = p["reveal"] === true;
  const [eye, setEye] = useState<{ readonly value: boolean; readonly basedOn: boolean } | null>(null);
  const shown = eye !== null && eye.basedOn === revealProp ? eye.value : revealProp;
  useLayoutEffect(() => {
    setEye(null);
  }, [revealProp]);
  const hidden = secret && !shown;
  const display = hidden ? maskSecret(text) : text;
  const hasGhost = !secret && ghost !== undefined && ghost !== "";
  const showPlaceholder = text === "" && !hasGhost;
  const selection =
    anchor !== undefined && anchor !== cursor
      ? { from: Math.min(anchor, cursor), to: Math.max(anchor, cursor) }
      : undefined;
  const iconName = nonEmpty(p["icon"]) && lucideName(p["icon"]) !== undefined ? p["icon"] : undefined;
  const prefix = nonEmpty(p["prefix"]) ? p["prefix"] : undefined;
  const suffix = nonEmpty(p["suffix"]) ? p["suffix"] : undefined;
  const unit = nonEmpty(p["unit"]) ? p["unit"] : undefined;
  const clear = p["clear"] === true;
  const stepper = p["stepper"] === true;
  const keyLabel = keyChordLabel(p["keys"]);
  const buttons = records(p["buttons"]).filter((button) => nonEmpty(button["act"]));
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const caretRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const caret = caretRef.current;
    if (scroller === null || caret === null) return;
    const left = caret.offsetLeft;
    const right = left + 2;
    if (left < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, left - 8);
    else if (right > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = right - scroller.clientWidth + 8;
    }
  }, [display, cursor]);

  const sendAct = (act: string): void => {
    if (surface === null || inert) return;
    surface.send({ ev: "action", id: node.id, act });
  };
  const runButton = (act: string): void => {
    if (surface === null || inert) return;
    const equals = act.indexOf("=");
    const name = equals < 0 ? act : act.slice(0, equals);
    if (name === "copy") {
      if (typeof navigator !== "undefined") void navigator.clipboard?.writeText(text);
      return;
    }
    surface.send({
      ev: "action",
      id: node.id,
      act: name,
      ...(equals < 0 ? {} : { value: act.slice(equals + 1) }),
    });
  };
  const toggleShown = (): void => {
    if (surface === null || inert) return;
    setEye({ value: !shown, basedOn: revealProp });
  };

  const caret = readonly ? null : (
    <span ref={caretRef} className="sf-caret relative inline-block h-[1.2em] w-0 align-middle" aria-hidden="true">
      <span className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-primary" />
    </span>
  );
  const ghostNode =
    hasGhost && ghost !== undefined ? (
      <span className="sf-ed-ghost text-dim" aria-hidden="true">
        {ghost}
      </span>
    ) : null;
  const parts: ReactNode[] = [];
  const bounds = [
    ...new Set([0, cursor, ...(selection === undefined ? [] : [selection.from, selection.to]), display.length]),
  ].toSorted((first, second) => first - second);
  const insertPoint = (at: number): void => {
    if (caret !== null) parts.push(<Fragment key={`caret-${at}`}>{caret}</Fragment>);
    if (ghostNode !== null) parts.push(<Fragment key={`ghost-${at}`}>{ghostNode}</Fragment>);
  };
  for (let index = 0; index < bounds.length - 1; index += 1) {
    const from = bounds[index] ?? 0;
    const to = bounds[index + 1] ?? from;
    if (from === cursor) insertPoint(from);
    if (to <= from) continue;
    const slice = display.slice(from, to);
    const selected = selection !== undefined && from >= selection.from && to <= selection.to;
    parts.push(
      selected ? (
        <span key={`sel-${from}`} className="sf-ed-sel rounded-sm bg-primary/30">
          {slice}
        </span>
      ) : (
        <Fragment key={`txt-${from}`}>{slice}</Fragment>
      ),
    );
  }
  if (cursor === display.length) insertPoint(display.length);

  const endParts: ReactNode[] = [];
  if (suffix !== undefined) {
    endParts.push(
      <span
        key="suffix"
        className={cn(
          "sf-in-well sf-in-suf flex shrink-0 items-center whitespace-nowrap bg-muted/70 px-2 text-muted-foreground",
          fieldLook && "border-l border-border",
        )}
      >
        {suffix}
      </span>,
    );
  }
  if (secret) {
    endParts.push(
      <button
        key="eye"
        type="button"
        aria-label={shown ? "Hide" : "Show"}
        aria-pressed={shown}
        title={shown ? "Hide" : "Show"}
        disabled={inert}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          toggleShown();
        }}
        className={cn(
          "sf-in-seg sf-in-eye sf-in-act only-ic inline-flex shrink-0 items-center px-1.5 text-muted-foreground",
          fieldLook && "border-l border-border",
          !inert && "hover:bg-muted hover:text-foreground",
          inert && "cursor-default opacity-50",
        )}
      >
        <Glyph name={shown ? "eye-off" : "eye"} size={14} />
      </button>,
    );
  }
  for (const [index, button] of buttons.entries()) {
    endParts.push(<AddonButton key={`button-${index}`} button={button} framed={fieldLook} onAct={runButton} />);
  }
  if (stepper) {
    endParts.push(
      <span
        key="stepper"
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
            disabled={readonly || inert}
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              if (!readonly) sendAct(act);
            }}
            className="sf-in-stepb sf-in-act flex flex-1 items-center justify-center px-1 text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:cursor-default disabled:opacity-40"
          >
            <Glyph name={act === "inc" ? "chev-up" : "chev"} size={10} />
          </button>
        ))}
      </span>,
    );
  }

  return (
    <div
      role="textbox"
      aria-multiline="false"
      aria-label={inputAriaLabel(p)}
      aria-placeholder={placeholderText === "" ? undefined : placeholderText}
      aria-readonly={readonly || undefined}
      aria-disabled={inert || undefined}
      data-id={node.id}
      data-variant={variant}
      title={disabledReason}
      onMouseDown={(event: MouseEvent<HTMLDivElement>) => event.preventDefault()}
      className={cn(
        "sf-input relative flex min-w-0 items-stretch overflow-hidden text-sm text-foreground",
        fieldLook
          ? "h-[30px] w-full rounded-lg border border-border bg-card"
          : "min-h-[25px] w-full rounded-md bg-muted",
        mono && "font-mono",
        readonly && "readonly",
        inert && "opacity-60",
        text === "" && "empty",
        secret && "secret",
        secret && shown && "revealed",
        selection !== undefined && "selecting",
      )}
    >
      {prefix === undefined ? null : (
        <span
          className={cn(
            "sf-in-well sf-in-pre flex shrink-0 items-center whitespace-nowrap bg-muted/70 px-2 text-muted-foreground",
            fieldLook && "border-r border-border",
          )}
        >
          {prefix}
        </span>
      )}
      {iconName === undefined ? null : (
        <span className="sf-in-ic flex shrink-0 items-center pl-2 pr-1 text-muted-foreground">
          <Glyph name={iconName} />
        </span>
      )}
      <div
        ref={scrollerRef}
        className="sf-ed-scroll relative flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div
          className={cn(
            "sf-ed-text flex min-w-max items-center whitespace-pre",
            iconName === undefined ? "px-2" : "pr-2",
          )}
        >
          {promptText === "" ? null : (
            <span className="sf-ed-prompt text-muted-foreground">
              <Spans value={p["prompt"]} />
            </span>
          )}
          {parts}
          {showPlaceholder && placeholderText !== "" ? (
            <span className="sf-ed-ph text-muted-foreground">
              <Spans value={p["placeholder"]} />
            </span>
          ) : null}
        </div>
      </div>
      {unit === undefined ? null : (
        <span className="sf-in-unit flex shrink-0 items-center whitespace-nowrap pl-1 pr-1.5 text-muted-foreground">
          {unit}
        </span>
      )}
      {clear && text !== "" && !readonly ? (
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
            if (!readonly) sendAct("clear");
          }}
          className={cn(
            "sf-in-x sf-in-act inline-flex shrink-0 items-center px-1.5 text-muted-foreground",
            !inert && "hover:text-foreground",
            inert && "cursor-default opacity-50",
          )}
        >
          <Glyph name="x-circle" size={14} />
        </button>
      ) : null}
      {keyLabel === undefined || text !== "" ? null : (
        <span className="sf-in-keys flex shrink-0 items-center px-1.5 text-muted-foreground" aria-hidden="true">
          <kbd className="rounded border border-border px-1 font-mono text-[10px] text-muted-foreground">
            {keyLabel}
          </kbd>
        </span>
      )}
      {endParts.length === 0 ? null : <span className="sf-in-end flex shrink-0 items-stretch">{endParts}</span>}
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
          {status.note === undefined ? null : (
            <div
              id={noteId}
              role={status.note.tone === "muted" ? undefined : "alert"}
              className={cn("sf-field-note flex items-start gap-1 text-xs", noteTone(status.note.tone))}
            >
              {status.note.tone !== "muted" && !labelPresent ? toneIcon(status.note.tone) : null}
              <span className="sf-field-msg min-w-0 break-words">
                <Spans value={status.note.value} />
              </span>
            </div>
          )}
        </div>
        <div className="sf-field-ctl flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>
      </div>
    );
  }

  const note =
    status.note === undefined ? null : (
      <div
        id={noteId}
        role={status.note.tone === "muted" ? undefined : "alert"}
        className={cn("sf-field-note flex items-start gap-1 text-xs", noteTone(status.note.tone))}
      >
        {status.note.tone === "muted" ? null : toneIcon(status.note.tone)}
        <span className="sf-field-msg min-w-0 break-words">
          <Spans value={status.note.value} />
        </span>
      </div>
    );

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
