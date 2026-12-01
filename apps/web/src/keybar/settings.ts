import {
  DEFAULT_KEY_IDS,
  PAD_KEY_ID,
  PREVIOUS_DEFAULT_KEY_IDS,
  SPECIAL_KEYS,
  VERSION_2_DEFAULT_KEY_IDS,
} from "./catalog.ts";
import { MAX_TEXT_BYTES } from "./custom.ts";
import { isPackId } from "./packs.ts";

export const KEYBAR_VERSION = 3;

/** A key the person defined: the label it shows, what they typed, and the exact bytes it sends. */
export interface CustomKey {
  readonly id: string;
  readonly label: string;
  readonly input: string;
  readonly bytes: string;
}

/**
 * This device's keys bar, versioned and JSON-shaped so a later mesh sync can merge it by id. Nothing here is
 * device-specific except the ids of the person's own keys, so the same document can be compared across devices.
 */
export interface KeyBarSettings {
  readonly version: typeof KEYBAR_VERSION;
  /** The special keys in the bar's row, in the order it draws them. */
  readonly keys: readonly string[];
  /** The packs whose tabs the bar shows, in tab order. */
  readonly packs: readonly string[];
  /** The pack the bar shows, or null for the special keys only. */
  readonly activePack: string | null;
  /** The Favorites pack's keys, in order. */
  readonly favorites: readonly CustomKey[];
}

export function defaultSettings(): KeyBarSettings {
  return { version: KEYBAR_VERSION, keys: DEFAULT_KEY_IDS, packs: [], activePack: null, favorites: [] };
}

const SPECIAL_IDS: ReadonlySet<string> = new Set(SPECIAL_KEYS.map((entry) => entry.id));

function onlyStrings(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === "string");
}

function distinct(values: readonly string[], allowed: (value: string) => boolean): readonly string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (!allowed(value) || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && name in value ? Reflect.get(value, name) : undefined;
}

function customKey(value: unknown): CustomKey | null {
  const id = field(value, "id");
  const label = field(value, "label");
  const input = field(value, "input");
  const bytes = field(value, "bytes");
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label.trim() === "") return null;
  if (typeof input !== "string") return null;
  if (typeof bytes !== "string" || bytes === "" || bytes.length > MAX_TEXT_BYTES) return null;
  return { id, label, input, bytes };
}

/** Two favorites with one id would break removal, renaming and the list's React keys, so a stored duplicate is dropped. */
function distinctFavorites(entries: readonly CustomKey[]): readonly CustomKey[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

const same = (keys: readonly string[], row: readonly string[]): boolean =>
  keys.length === row.length && keys.every((id, index) => id === row[index]);

/** The row a bar draws: the person's own, or, while it is still the default, the one the device's design calls for. */
export const rowOf = (settings: KeyBarSettings, deviceDefault: readonly string[] | undefined): readonly string[] =>
  deviceDefault !== undefined && same(settings.keys, DEFAULT_KEY_IDS) ? deviceDefault : settings.keys;

/**
 * A stored row as today's bar takes it. A row equal to its version's default was never customized, so it becomes
 * today's default. Any other version-1 row keeps its order and gains the arrow pad's key at its end where it lacks one,
 * so nobody loses the pad; an empty row stays empty, since its owner removed every key on purpose. Any other later row is
 * taken as stored, so a key removed in Settings stays removed, except a version-2 row still holding the version-1
 * default exactly: a bundle from before the strip could save it as version 2 without anyone choosing it (#3139).
 */
function migrated(version: unknown, keys: readonly string[]): readonly string[] {
  if (version === 1) {
    if (same(keys, PREVIOUS_DEFAULT_KEY_IDS)) return DEFAULT_KEY_IDS;
    return keys.length === 0 || keys.includes(PAD_KEY_ID) ? keys : [...keys, PAD_KEY_ID];
  }
  const untouched = same(keys, VERSION_2_DEFAULT_KEY_IDS) || same(keys, PREVIOUS_DEFAULT_KEY_IDS);
  return version === 2 && untouched ? DEFAULT_KEY_IDS : keys;
}

/**
 * Reads a stored document, version 1 migrated as `fromVersion1` says. Anything unreadable falls back to the defaults, and a field that is missing takes its
 * default while a field that is present but empty stays empty: a person who removed every key keeps an empty bar.
 */
export function reviveSettings(stored: unknown): KeyBarSettings {
  const version = field(stored, "version");
  if (version !== KEYBAR_VERSION && version !== 1 && version !== 2) return defaultSettings();
  const keys = onlyStrings(field(stored, "keys"));
  const packs = onlyStrings(field(stored, "packs"));
  const favorites = field(stored, "favorites");
  const activePack = field(stored, "activePack");
  const kept = packs === null ? [] : distinct(packs, isPackId);
  return {
    version: KEYBAR_VERSION,
    keys:
      keys === null
        ? DEFAULT_KEY_IDS
        : migrated(
            version,
            distinct(keys, (id) => SPECIAL_IDS.has(id)),
          ),
    packs: kept,
    activePack: typeof activePack === "string" && kept.includes(activePack) ? activePack : null,
    favorites:
      favorites === null || !Array.isArray(favorites)
        ? []
        : distinctFavorites(favorites.map(customKey).filter((entry): entry is CustomKey => entry !== null)),
  };
}
