import { useSyncExternalStore } from "react";
import { DeviceDocStore } from "../storage/device-doc.ts";
import { deviceStore, memoryStore, type DocumentStore } from "../storage/idb.ts";
import { EMPTY_CONFIG, type TerminalConfig } from "./config.ts";
import { KEY_BY_NAME } from "./keys.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";

const KEY = "terminal-config";
const LEGACY_APPEARANCE = "doriface.appearance";
/** The old appearance font size defaulted to 14 px; only a changed value is worth carrying over. */
const LEGACY_DEFAULT_PX = 14;

/** Entries for settings this build does not know (a newer build's), kept as they are by the next save. */
const foreign = (stored: unknown): readonly unknown[] =>
  Array.isArray(stored)
    ? stored.filter((entry) => Array.isArray(entry) && typeof entry[0] === "string" && !KEY_BY_NAME.has(entry[0]))
    : [];

function revive(stored: unknown): TerminalConfig {
  if (!Array.isArray(stored)) return EMPTY_CONFIG;
  const config = new Map<string, readonly string[]>();
  for (const entry of stored) {
    if (!Array.isArray(entry)) continue;
    const [key, values] = entry;
    if (typeof key === "string" && KEY_BY_NAME.has(key) && Array.isArray(values)) {
      config.set(
        key,
        values.filter((v): v is string => typeof v === "string"),
      );
    }
  }
  return config;
}

/** The terminal font size older builds kept in the appearance settings, in pixels. */
export interface LegacyFontSize {
  /** The size worth carrying over, or null when there is none or it was the old default. */
  read(): number | null;
  /** Drops it from the appearance record; called only once the migrated value is stored. */
  clear(): void;
}

export const NO_LEGACY_FONT_SIZE: LegacyFontSize = { read: () => null, clear: () => undefined };

function parseAppearance(storage: Pick<Storage, "getItem">): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(LEGACY_APPEARANCE) ?? "null");
    return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : null;
  } catch {
    return null;
  }
}

export function legacyFontSize(storage: Pick<Storage, "getItem" | "setItem"> = guardedLocalStorage()): LegacyFontSize {
  return {
    read: () => {
      const size = parseAppearance(storage)?.["fontSize"];
      return typeof size === "number" && size !== LEGACY_DEFAULT_PX ? size : null;
    },
    clear: () => {
      const appearance = parseAppearance(storage);
      if (appearance === null || !("fontSize" in appearance)) return;
      const { fontSize: _dropped, ...rest } = appearance;
      storage.setItem(LEGACY_APPEARANCE, JSON.stringify(rest));
    },
  };
}

/** Ghostty sizes fonts in points; 1 px is 0.75 pt, kept to the half-point steps the control offers. */
const pxToPt = (px: number): string => String(Math.round(px * 1.5) / 2);

/** The device's terminal config, observed by open terminals. */
export class TerminalConfigStore extends DeviceDocStore<TerminalConfig> {
  constructor(storage: DocumentStore, legacy: LegacyFontSize = NO_LEGACY_FONT_SIZE) {
    super(storage, KEY, {
      initial: EMPTY_CONFIG,
      read: revive,
      write: (config, stored) => [...config, ...foreign(stored)],
      migrate: async (raw) => {
        if (raw !== undefined) return raw;
        const px = legacy.read();
        let now: unknown;
        if (px !== null) await storage.change(KEY, (held) => (now = held ?? [["font-size", [pxToPt(px)]]]));
        legacy.clear();
        return now;
      },
    });
  }

  get config(): TerminalConfig {
    return this.value;
  }
}

export const terminalConfigStore =
  typeof indexedDB === "undefined"
    ? new TerminalConfigStore(memoryStore())
    : new TerminalConfigStore(deviceStore, legacyFontSize());

export function useTerminalConfig(store: TerminalConfigStore = terminalConfigStore): TerminalConfig {
  return useSyncExternalStore(store.subscribe, () => store.config);
}

export function useTerminalConfigError(store: TerminalConfigStore = terminalConfigStore): Error | null {
  return useSyncExternalStore(store.subscribe, () => store.error);
}
