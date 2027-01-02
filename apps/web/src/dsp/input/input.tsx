import { cn } from "@doriface/ui";
import { type MouseEvent, type ReactNode, useLayoutEffect, useState } from "react";
import type { DspNode } from "../document.ts";
import { Glyph, lucideName } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { nonEmpty, str } from "../props.ts";
import { records, spansText } from "../spans.tsx";
import { AddonButton } from "./addon-button.tsx";
import { Affix, ClearButton, SecretEye, Stepper } from "./input-end.tsx";
import { clampOffset, inputAriaLabel, inputVariant, maskSecret } from "./input-props.ts";
import { InputText } from "./input-text.tsx";
import { keyChordLabel } from "./key-label.ts";

export function Input({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const surface = useSurface();
  const text = str(p["text"]) ?? "";
  const cursor = clampOffset(p["cursor"], text);
  const anchor = typeof p["anchor"] === "number" ? clampOffset(p["anchor"], text) : undefined;
  const placeholderText = spansText(p["placeholder"]);
  const readonly = p["readonly"] === true;
  const disabledReason = nonEmpty(p["disabled"]);
  const inert = p["disabled"] === true || disabledReason !== undefined;
  const variant = inputVariant(p);
  const fieldLook = variant === "field";
  const secret = p["secret"] === true;
  const revealProp = p["reveal"] === true;
  const [eye, setEye] = useState<{ readonly value: boolean; readonly basedOn: boolean } | null>(null);
  const shown = eye !== null && eye.basedOn === revealProp ? eye.value : revealProp;
  useLayoutEffect(() => {
    setEye(null);
  }, [revealProp]);
  const selection =
    anchor !== undefined && anchor !== cursor
      ? { from: Math.min(anchor, cursor), to: Math.max(anchor, cursor) }
      : undefined;
  const icon = nonEmpty(p["icon"]);
  const iconName = icon !== undefined && lucideName(icon) !== undefined ? icon : undefined;
  const prefix = nonEmpty(p["prefix"]);
  const suffix = nonEmpty(p["suffix"]);
  const unit = nonEmpty(p["unit"]);
  const stepper = p["stepper"] === true;
  const keyLabel = keyChordLabel(p["keys"]);
  const buttons = records(p["buttons"]).filter((button) => nonEmpty(button["act"]) !== undefined);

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
        p["mono"] === true && "font-mono",
        readonly && "readonly",
        inert && "opacity-60",
        text === "" && "empty",
        secret && "secret",
        secret && shown && "revealed",
        selection !== undefined && "selecting",
      )}
    >
      {prefix === undefined ? null : <Affix text={prefix} at="pre" fieldLook={fieldLook} />}
      {iconName === undefined ? null : (
        <span className="sf-in-ic flex shrink-0 items-center pl-2 pr-1 text-muted-foreground">
          <Glyph name={iconName} />
        </span>
      )}
      <InputText
        p={p}
        text={text}
        display={secret && !shown ? maskSecret(text) : text}
        selection={selection}
        readonly={readonly}
        afterIcon={iconName !== undefined}
      />
      {unit === undefined ? null : (
        <span className="sf-in-unit flex shrink-0 items-center whitespace-nowrap pl-1 pr-1.5 text-muted-foreground">
          {unit}
        </span>
      )}
      {p["clear"] === true && text !== "" && !readonly ? (
        <ClearButton inert={inert} onClear={() => sendAct("clear")} />
      ) : null}
      {keyLabel === undefined || text !== "" ? null : (
        <span className="sf-in-keys flex shrink-0 items-center px-1.5 text-muted-foreground" aria-hidden="true">
          <kbd className="rounded border border-border px-1 font-mono text-[10px] text-muted-foreground">
            {keyLabel}
          </kbd>
        </span>
      )}
      {suffix === undefined && !secret && buttons.length === 0 && !stepper ? null : (
        <span className="sf-in-end flex shrink-0 items-stretch">
          {suffix === undefined ? null : <Affix text={suffix} at="suf" fieldLook={fieldLook} />}
          {secret ? <SecretEye shown={shown} inert={inert} fieldLook={fieldLook} onToggle={toggleShown} /> : null}
          {buttons.map((button, index) => (
            <AddonButton key={index} button={button} framed={fieldLook} onAct={runButton} />
          ))}
          {stepper ? <Stepper disabled={readonly || inert} fieldLook={fieldLook} onStep={sendAct} /> : null}
        </span>
      )}
    </div>
  );
}
