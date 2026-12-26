import { IconButton, Input, NumberStepper, SegmentedControl, Switch, cn } from "@doriface/ui";
import { Plus, X } from "lucide-react";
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

const OPTIONAL_BOOL = [
  { value: "", label: "Programs" },
  { value: "true", label: "On" },
  { value: "false", label: "Off" },
] as const;

/** One text value, committed on blur or Enter after the key's own check. */
function TextValue({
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
function SingleValue({ def, values, disabled, onCommit, onInvalid }: KeyControlProps) {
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

interface Entry {
  readonly id: string;
  readonly value: string;
}

/** Imported values may repeat. Local edits carry the surviving identities through a deletion. */
function initialEntries(values: readonly string[]): readonly Entry[] {
  const copies = new Map<string, number>();
  return values.map((value) => {
    const copy = copies.get(value) ?? 0;
    copies.set(value, copy + 1);
    return { id: `saved-${copy}-${value}`, value };
  });
}

function ListValue({ def, values, disabled, onCommit, onInvalid }: KeyControlProps) {
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  // Set only when Enter committed the new field and closed it: focus goes back to Add instead of the page body.
  const backToAdd = useRef(false);
  useEffect(() => {
    if (adding || !backToAdd.current) return;
    backToAdd.current = false;
    addButton.current?.focus();
  }, [adding]);
  // Until the queued storage update publishes the next array, React can still render the current one.
  const [versions, setVersions] = useState<ReadonlyMap<readonly string[], readonly Entry[]>>();
  const entries = versions?.get(values) ?? initialEntries(values);
  const sequence = useRef(0);
  const fresh = (value: string): Entry => ({ id: `local-${++sequence.current}`, value });
  const errors = useRef(new Map<string, string>());
  const report = () => onInvalid(errors.current.values().next().value ?? null);
  const errorFor = (id: string) => (reason: string | null) => {
    if (reason === null) errors.current.delete(id);
    else errors.current.set(id, reason);
    report();
  };
  const commit = (next: readonly Entry[]) => {
    const updated = next.map((entry) => entry.value);
    setVersions(
      new Map([
        [values, entries],
        [updated, next],
      ]),
    );
    onCommit(updated);
    report();
  };
  const set = (id: string, value: string): void => {
    commit(entries.map((entry) => (entry.id === id ? fresh(value) : entry)).filter((entry) => entry.value !== ""));
  };
  return (
    <ul className="flex w-full flex-col gap-1.5 sm:w-auto">
      {entries.map(({ value, id }) => (
        <li key={id} className="flex items-center gap-1">
          <TextValue
            def={def}
            value={value}
            disabled={disabled}
            onCommit={(next) => set(id, next)}
            onInvalid={errorFor(id)}
          />
          <IconButton label={`Remove ${value}`} icon={<X />} disabled={disabled} onClick={() => set(id, "")} />
        </li>
      ))}
      <li className="flex items-center gap-1">
        {adding ? (
          <TextValue
            def={def}
            value=""
            disabled={disabled}
            autoFocus
            placeholder={PLACEHOLDER[def.kind.type] ?? ""}
            onCommit={(next) => {
              setAdding(false);
              if (next !== "") commit([...entries, fresh(next)]);
            }}
            onEnterCommit={() => {
              backToAdd.current = true;
            }}
            onInvalid={errorFor("new")}
          />
        ) : (
          <IconButton
            ref={addButton}
            label={`Add ${def.key}`}
            icon={<Plus />}
            disabled={disabled}
            onClick={() => setAdding(true)}
          />
        )}
      </li>
    </ul>
  );
}

const PLACEHOLDER: Readonly<Record<string, string>> = {
  text: "Family name",
  feature: "-calt",
  variation: "wght=500",
  palette: "0=#000000",
  color: "#rrggbb",
  metric: "10%",
  padding: "4,8",
  theme: "light:Day,dark:Night",
};

/** The control for a key, chosen by the key's kind. */
export function KeyControl(props: KeyControlProps) {
  const { def, values, disabled, onCommit } = props;
  const value = values.at(-1) ?? "";
  const kind = def.kind;
  if (def.repeatable) return <ListValue {...props} />;
  // Ghostty's true and clipboard modes share the browser clipboard: one toggle preserves both imported values.
  if (kind.type === "bool" || def.key === "copy-on-select") {
    return (
      <span className="flex">
        <Switch
          aria-label={def.label ?? def.key}
          disabled={disabled}
          checked={value === "true" || value === "clipboard"}
          onCheckedChange={(checked) => onCommit([checked ? "true" : "false"])}
        />
      </span>
    );
  }
  switch (kind.type) {
    case "optional-bool":
      return (
        <SegmentedControl
          label={def.key}
          disabled={disabled}
          options={OPTIONAL_BOOL}
          value={value}
          onValueChange={(next) => onCommit([next])}
        />
      );
    case "enum":
      return (
        <SegmentedControl
          label={def.key}
          disabled={disabled}
          options={kind.values.map((entry) => ({ value: entry, label: entry.replace("_", " ") }))}
          value={value}
          onValueChange={(next) => onCommit([next])}
        />
      );
    case "number":
      return (
        <NumberStepper
          label={def.label ?? def.key}
          disabled={disabled}
          min={kind.min}
          max={kind.max}
          step={kind.step}
          value={Number(value)}
          onValueChange={(next) => {
            if (next !== null) onCommit([String(next)]);
          }}
        />
      );
    default:
      return <SingleValue {...props} />;
  }
}
