import { NumberStepper, SegmentedControl, Switch } from "@doriface/ui";
import { type KeyControlProps, OPTIONAL_BOOL, SingleValue } from "./terminal-value.tsx";
import { ListValue } from "./terminal-list-value.tsx";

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
