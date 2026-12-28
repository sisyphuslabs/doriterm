import { useSyncExternalStore } from "react";
import { DeviceDocStore } from "../storage/device-doc.ts";
import { deviceStore, memoryStore, type DocumentStore } from "../storage/idb.ts";
import { defaultSettings, type KeyBarSettings, KEYBAR_VERSION, reviveSettings } from "./settings.ts";

const KEY = "key-bar";

/** The stored keys bar is a newer build's: this one shows its defaults and writes nothing, as with the keymap. */
export class NewerKeyBarError extends Error {
  constructor() {
    super("The key bar was saved by a newer version of Doriterm; it is left as it is.");
    this.name = "NewerKeyBarError";
  }
}

function readKeyBar(stored: unknown): KeyBarSettings {
  const version: unknown = typeof stored === "object" && stored !== null ? Reflect.get(stored, "version") : undefined;
  if (typeof version === "number" && version > KEYBAR_VERSION) throw new NewerKeyBarError();
  return reviveSettings(stored);
}

/** What is saved over `stored`: ids and fields of a newer build of this version stay, each id after the one before it. */
function writeKeyBar(settings: KeyBarSettings, stored: unknown): unknown {
  if (typeof stored !== "object" || stored === null || Reflect.get(stored, "version") !== KEYBAR_VERSION)
    return settings;
  const read = reviveSettings(stored);
  const withUnknown = (list: "keys" | "packs"): readonly string[] => {
    const held: unknown = Reflect.get(stored, list);
    const was = Array.isArray(held) ? held.filter((id): id is string => typeof id === "string") : [];
    const now = [...settings[list]];
    for (const [at, id] of was.entries()) {
      if (read[list].includes(id)) continue;
      now.splice(now.indexOf(was.slice(0, at).findLast((each) => now.includes(each)) ?? "") + 1, 0, id);
    }
    return now;
  };
  return { ...stored, ...settings, keys: withUnknown("keys"), packs: withUnknown("packs") };
}

/** This device's keys bar. */
export class KeyBarStore extends DeviceDocStore<KeyBarSettings> {
  constructor(storage: DocumentStore) {
    super(storage, KEY, { initial: defaultSettings(), read: readKeyBar, write: writeKeyBar });
  }

  get settings(): KeyBarSettings {
    return this.value;
  }
}

export const keyBarStore =
  typeof indexedDB === "undefined" ? new KeyBarStore(memoryStore()) : new KeyBarStore(deviceStore);

export function useKeyBarSettings(store: KeyBarStore = keyBarStore): KeyBarSettings {
  return useSyncExternalStore(store.subscribe, () => store.settings);
}

export function useKeyBarError(store: KeyBarStore = keyBarStore): Error | null {
  return useSyncExternalStore(store.subscribe, () => store.error);
}
