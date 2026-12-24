import { useSyncExternalStore } from "react";
import { DeviceDocStore } from "../storage/device-doc.ts";
import { deviceStore, memoryStore, type DocumentStore } from "../storage/idb.ts";
import { checkBinding, NO_OVERRIDES, type Overrides } from "./keymap.ts";

const KEY = "keymap";
/** 2: `pane.split` became `pane.split:right` when split down arrived, so a build before that leaves this keymap alone. */
export const KEYMAP_VERSION = 2;

/** The stored keymap is a newer build's: this one reads its defaults and writes nothing. */
export class NewerKeymapError extends Error {
  constructor() {
    super("The keymap was saved by a newer version of Doriterm; it is left as it is.");
    this.name = "NewerKeymapError";
  }
}

interface Stored {
  readonly version: number;
  readonly bindings: readonly (readonly [string, string | null])[];
}

function isStored(value: unknown): value is Stored {
  if (typeof value !== "object" || value === null) return false;
  const version: unknown = Reflect.get(value, "version");
  const bindings: unknown = Reflect.get(value, "bindings");
  return typeof version === "number" && Array.isArray(bindings);
}

/** Actions renamed since a binding was saved: split became split right when split down arrived. */
const RENAMED: Readonly<Record<string, string>> = { "pane.split": "pane.split:right" };

/** Bindings to actions this build does not know (a newer build's), kept so the next save writes them back. */
type Foreign = ReadonlyMap<string, string>;

interface Read {
  readonly overrides: Overrides;
  readonly foreign: Foreign;
}

/** Older layouts are read through here; a shape this version cannot read keeps the defaults. */
function migrate(layout: Stored): Read {
  const overrides = new Map<string, string | null>();
  const foreign = new Map<string, string>();
  for (const entry of layout.bindings) {
    if (!Array.isArray(entry)) continue;
    const [trigger, saved] = entry;
    if (typeof trigger !== "string" || (typeof saved !== "string" && saved !== null)) continue;
    const action = saved === null ? null : (RENAMED[saved] ?? saved);
    const checked = checkBinding(trigger, action);
    if (checked.ok) overrides.set(checked.trigger, action);
    else if (action !== null) {
      const key = checkBinding(trigger, null);
      if (key.ok) foreign.set(key.trigger, action);
    }
  }
  return { overrides, foreign };
}

/** A stored keymap as this build reads it. A newer build's is refused, so going back a version never rewrites it. */
function read(raw: unknown): Read {
  if (!isStored(raw)) return { overrides: NO_OVERRIDES, foreign: new Map() };
  if (raw.version > KEYMAP_VERSION) throw new NewerKeymapError();
  return migrate(raw);
}

/** What is saved: this build's bindings, then the unknown ones on keys it does not bind itself. */
function stored(overrides: Overrides, foreign: Foreign): Stored {
  const kept = [...foreign].filter(([trigger]) => !overrides.has(trigger));
  return { version: KEYMAP_VERSION, bindings: [...overrides, ...kept] };
}

export class KeymapStore extends DeviceDocStore<Overrides> {
  constructor(storage: DocumentStore) {
    super(storage, KEY, {
      initial: NO_OVERRIDES,
      read: (raw) => read(raw).overrides,
      write: (overrides, raw) => stored(overrides, read(raw).foreign),
      migrate: async (raw) => {
        if (!isStored(raw) || raw.version >= KEYMAP_VERSION) return raw;
        await storage.put(`${KEY}.backup.v${raw.version}`, raw);
        let now: unknown = raw;
        await storage.change(KEY, (held) => {
          const { overrides, foreign } = read(held);
          now = isStored(held) && held.version < KEYMAP_VERSION ? stored(overrides, foreign) : held;
          return now;
        });
        return now;
      },
    });
  }

  get overrides(): Overrides {
    return this.value;
  }

  /** Refuses the whole write when any binding is invalid, so storage never holds a bad trigger. */
  override update(change: (current: Overrides) => Overrides): Promise<void> {
    return super.update((current) => {
      const next = change(current);
      for (const [trigger, action] of next) {
        const checked = checkBinding(trigger, action);
        if (!checked.ok) throw new Error(checked.reason);
      }
      return next;
    });
  }
}

export const keymapStore = new KeymapStore(typeof indexedDB === "undefined" ? memoryStore() : deviceStore);

export function useOverrides(store: KeymapStore = keymapStore): Overrides {
  return useSyncExternalStore(store.subscribe, () => store.overrides);
}

export function useKeymapError(store: KeymapStore = keymapStore): Error | null {
  return useSyncExternalStore(store.subscribe, () => store.error);
}
