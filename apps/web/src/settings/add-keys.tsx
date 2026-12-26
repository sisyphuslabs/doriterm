import { Button } from "@doriface/ui";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import { keyText, specialKeysOn } from "../keybar/catalog.ts";
import { restoreKey } from "../keybar/operations.ts";
import type { KeyBarSettings } from "../keybar/settings.ts";
import { keyBarStore } from "../keybar/store.ts";
import type { HostPlatform } from "../terminal/keys.ts";
import { captionClass } from "./row-classes.ts";

export interface AddKeysProps {
  readonly settings: KeyBarSettings;
  readonly host: HostPlatform;
  readonly readOnly: boolean;
}

/**
 * The order Add keys offers what the bar lacks, mockup P8's first: Alt, Shift Tab and the control chords, then the keys
 * that move, then the rest in the catalog's order.
 */
const OFFERED_FIRST = ["alt", "shifttab", "ctrl-z", "clear", "ctrl-r", "home", "end", "pageup", "pagedown", "delete"];
const priority = new Map(OFFERED_FIRST.map((id, index) => [id, index]));
const offered = (id: string): number => priority.get(id) ?? priority.size;

/** "Add keys": every key this host's bar can carry and does not, as pills; a tap puts it in the bar (mockup P8). */
export function AddKeys({ settings, host, readOnly }: AddKeysProps) {
  const missing = useMemo(() => {
    const present = new Set(settings.keys);
    return specialKeysOn(host)
      .filter((entry) => !present.has(entry.id))
      .toSorted((left, right) => offered(left.id) - offered(right.id));
  }, [host, settings.keys]);
  return (
    <section aria-label="Add keys" className="flex flex-col">
      <h3 className={captionClass}>Add keys</h3>
      {missing.length === 0 ? (
        <p className="px-(--settings-caption-inset) text-(length:--settings-row-detail) leading-5 text-muted-foreground">
          Every key is in the bar.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {missing.map((entry) => (
            <Button
              key={entry.id}
              data-restore-key={entry.id}
              variant="secondary"
              aria-label={`Add ${entry.name}`}
              disabled={readOnly}
              className="h-(--control) gap-1 rounded-full px-3.5 text-(length:--settings-row-title) font-normal text-foreground"
              onClick={() => void keyBarStore.update((current) => restoreKey(current, entry.id))}
            >
              <Plus aria-hidden />
              {keyText(entry)}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
