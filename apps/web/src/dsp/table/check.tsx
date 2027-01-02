import type { ReactNode } from "react";

export function Check({
  checked,
  disabled,
  mixed,
  label,
  onChange,
}: {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly mixed?: boolean;
  readonly label: string;
  readonly onChange: () => void;
}): ReactNode {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      ref={(box) => {
        if (box !== null) box.indeterminate = mixed === true;
      }}
      onClick={(event) => event.stopPropagation()}
      onChange={onChange}
      className="size-3.5 accent-primary"
    />
  );
}
