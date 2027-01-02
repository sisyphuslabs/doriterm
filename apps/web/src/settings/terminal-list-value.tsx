import { IconButton } from "@doriface/ui";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type KeyControlProps, TextValue, PLACEHOLDER } from "./terminal-value.tsx";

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

export function ListValue({ def, values, disabled, onCommit, onInvalid }: KeyControlProps) {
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
