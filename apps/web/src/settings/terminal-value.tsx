import { Input, cn } from "@doriface/ui";
import { type Ref, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { KeyDef } from "../ghostty/schema.ts";
import { checkValue, parseColor } from "../ghostty/values.ts";

export interface KeyControlProps {
  readonly def: KeyDef;
  readonly values: readonly string[];
  readonly disabled: boolean;
  /** Called only with values the key accepts; invalid text stays in the field with its reason. */
  readonly onCommit: (values: readonly string[]) => void;
  readonly onInvalid: (reason: string | null) => void;
}

export const OPTIONAL_BOOL = [
  { value: "", label: "Programs" },
  { value: "true", label: "On" },
  { value: "false", label: "Off" },
] as const;

/** One text value, committed on blur or Enter after the key's own check. */
export function TextValue({
  def,
  value,
  disabled,
  placeholder,
  autoFocus,
  inputRef,
  onCommit,
  onEnterCommit,
  onInvalid,
}: {
  readonly def: KeyDef;
  readonly value: string;
  readonly disabled: boolean;
  readonly placeholder?: string;
  readonly autoFocus?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly onCommit: (value: string) => void;
  /** After onCommit, when Enter (not a blur) committed a changed, valid value. */
  readonly onEnterCommit?: () => void;
  readonly onInvalid: (reason: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const clearError = useEffectEvent(() => {
    if (invalid) onInvalid(null);
  });
  useEffect(() => () => clearError(), []);
  /** True when the value was committed. */
  const commit = (): boolean => {
    if (draft === value) {
      setInvalid(false);
      onInvalid(null);
      return false;
    }
    const checked = draft === "" ? { ok: true as const } : checkValue(def.kind, draft);
    setInvalid(!checked.ok);
    onInvalid(checked.ok ? null : checked.reason);
    if (checked.ok) onCommit(draft);
    return checked.ok;
  };
  const swatch = def.kind.type === "color" ? parseColor(draft) : null;
  return (
    <span className="relative flex w-full items-center sm:w-56">
      {swatch === null ? null : (
        <span
          aria-hidden
          className="absolute left-2.5 size-3.5 rounded-xs border border-border"
          style={{ background: swatch }}
        />
      )}
      <Input
        aria-label={def.key}
        ref={inputRef}
        mono
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        invalid={invalid}
        value={draft}
        {...(placeholder === undefined ? {} : { placeholder })}
        {...(autoFocus === undefined ? {} : { autoFocus })}
        className={cn(swatch === null ? "" : "pl-8")}
        onValueChange={(next: string) => setDraft(next)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Consumed: a commit can move focus to a button, which would take this same Enter as a click.
          event.preventDefault();
          if (commit()) onEnterCommit?.();
        }}
      />
    </span>
  );
}

/** A reset or import replaces the draft. Enter keeps the keyboard on the same setting. */
export function SingleValue({ def, values, disabled, onCommit, onInvalid }: KeyControlProps) {
  const value = values.at(-1) ?? "";
  const focused = useRef(false);
  const field = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    if (focused.current) input.focus();
    return () => {
      focused.current = document.activeElement === input;
    };
  }, []);
  return (
    <TextValue
      key={value}
      inputRef={field}
      def={def}
      value={value}
      disabled={disabled}
      placeholder={PLACEHOLDER[def.kind.type] ?? ""}
      onCommit={(next) => onCommit(next === "" ? [] : [next])}
      onInvalid={onInvalid}
    />
  );
}

export const PLACEHOLDER: Readonly<Record<string, string>> = {
  text: "Family name",
  feature: "-calt",
  variation: "wght=500",
  palette: "0=#000000",
  color: "#rrggbb",
  metric: "10%",
  padding: "4,8",
  theme: "light:Day,dark:Night",
};
