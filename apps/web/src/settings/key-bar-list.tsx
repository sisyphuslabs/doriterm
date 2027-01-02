import { IconButton, RowDropCaret, RowDropIndicator, rowPlacement, useListDrag, cn } from "@doriface/ui";
import { GripVertical, Minus } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { keyText } from "../keybar/catalog.ts";
import { specialEntries } from "../keybar/entries.ts";
import { removeKey } from "../keybar/operations.ts";
import type { KeyBarSettings } from "../keybar/settings.ts";
import { keyBarStore } from "../keybar/store.ts";
import type { HostPlatform } from "../terminal/keys.ts";
import { inVisibleOrder } from "./key-order.ts";
import { listRowClass, rowListClass, rowValueClass } from "../appearance/row-classes.ts";
import { Subgroup } from "./settings-layout.tsx";

export interface KeyBarListProps {
  readonly settings: KeyBarSettings;
  readonly host: HostPlatform;
  readonly readOnly: boolean;
  /** Edit is on: each row leads with its remove button, the only place a key leaves the bar. */
  readonly editing: boolean;
}

/**
 * "In the bar · N": the bar's keys in the order it draws them. Every row's grip reorders by drag or by keyboard at any
 * time (mockup P8); only Edit adds the remove buttons, so a key cannot leave the bar by a stray tap.
 */
export function KeyBarList({ settings, host, readOnly, editing }: KeyBarListProps) {
  const list = useRef<HTMLUListElement | null>(null);
  const shown = specialEntries(settings, host);
  const ids = shown.map((entry) => entry.id);
  const { drag, settle, onPointerDown, onClickCapture } = useListDrag(list, ids, {
    onMove: readOnly ? undefined : (id, to) => reorder(id, to),
  });
  const [picked, setPicked] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const reorder = (id: string, to: number): void => {
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    void keyBarStore.update((current) => inVisibleOrder(current, next, settings.keys));
    // The row this grip belongs to moved in the DOM, which can drop focus: put it back so the next arrow key still lands
    // on the grip the person was holding, and Escape keeps cancelling the move instead of closing Settings.
    requestAnimationFrame(() => grips.current.get(id)?.focus());
  };
  const onGripKey = (event: KeyboardEvent<HTMLButtonElement>, id: string, index: number, name: string): void => {
    if (event.key === "Escape") {
      if (picked === null) return;
      event.preventDefault();
      setPicked(null);
      setSaid(`${name} put down at position ${index + 1} of ${shown.length}`);
      return;
    }
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (picked === null) {
        setPicked(id);
        setSaid(`${name} picked up. Use the arrow keys to move it, Space to drop it.`);
      } else if (picked === id) {
        setPicked(null);
        setSaid(`${name} dropped at position ${index + 1} of ${shown.length}`);
      }
      return;
    }
    if (picked !== id) return;
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (step === 0) return;
    const to = index + step;
    if (to < 0 || to >= shown.length) return;
    event.preventDefault();
    reorder(id, to);
    setSaid(`${name} moved to position ${to + 1} of ${shown.length}`);
  };
  const title = `In the bar · ${shown.length}`;
  return (
    // While a key is picked up this list owns Escape, so the screen's own close shortcut cannot fire under the move.
    <Subgroup label={title} title={title} data-captures-keys={picked === null ? undefined : ""}>
      <ul ref={list} className={cn("relative overflow-hidden", rowListClass)}>
        {shown.map((entry, index) => {
          const place = rowPlacement(entry.id, index, drag, settle);
          return (
            <li
              key={entry.id}
              data-drag-id={entry.id}
              data-edit-key={entry.id}
              data-list-row
              style={place.offset === 0 ? undefined : { translate: `0 ${place.offset}px` }}
              onPointerDown={(event) => onPointerDown(event, entry.id, index)}
              onClickCapture={onClickCapture}
              className={cn(listRowClass, "py-0", place.className)}
            >
              {editing ? (
                <IconButton
                  data-drag-ignore
                  label={`Remove ${entry.name}`}
                  icon={<Minus />}
                  className="size-6 rounded-full bg-destructive text-background hover:bg-destructive/90"
                  disabled={readOnly}
                  onClick={() => void keyBarStore.update((current) => removeKey(current, entry.id))}
                />
              ) : null}
              <span
                data-key-text
                className="min-w-0 flex-1 truncate text-(length:--settings-row-title) leading-[1.375rem] text-foreground"
              >
                {keyText(entry)}
              </span>
              <button
                type="button"
                ref={(element) => {
                  if (element === null) grips.current.delete(entry.id);
                  else grips.current.set(entry.id, element);
                }}
                aria-label={`Reorder ${entry.name}`}
                aria-pressed={picked === entry.id}
                disabled={readOnly}
                onKeyDown={(event) => onGripKey(event, entry.id, index, entry.name)}
                className={`flex size-11 items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring ${
                  picked === entry.id ? "bg-selected text-foreground" : "text-muted-foreground"
                }`}
              >
                <GripVertical className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
        {shown.length === 0 ? (
          <li data-list-row className={cn(listRowClass, rowValueClass)}>
            The bar has no keys. Add one below.
          </li>
        ) : null}
        {drag === null ? null : <RowDropIndicator drag={drag} />}
        {drag === null ? null : <RowDropCaret drag={drag} />}
      </ul>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </Subgroup>
  );
}
