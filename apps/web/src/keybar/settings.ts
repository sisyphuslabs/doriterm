import {
  DEFAULT_KEY_IDS,
  PAD_KEY_ID,
  RETIRED_DEFAULT_KEY_ROWS,
  SPECIAL_KEYS,
  VERSION_3_DEFAULT_KEY_IDS,
} from "./catalog.ts";
import { MAX_TEXT_BYTES } from "./custom.ts";
import { isPackId } from "./packs.ts";

export const KEYBAR_VERSION = 4;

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
  /** Where this device's person moved the arrow pad from where it opens, and whether they pinned it there (#2616). */
  readonly pad: PadPlace;
}

export interface PadPlace {
  readonly x: number;
  readonly y: number;
  readonly locked: boolean;
}

const PAD_AT_KEY: PadPlace = { x: 0, y: 0, locked: false };

export function defaultSettings(): KeyBarSettings {
  return {
    version: KEYBAR_VERSION,
    keys: DEFAULT_KEY_IDS,
    packs: [],
    activePack: null,
    favorites: [],
    pad: PAD_AT_KEY,
  };
}

const wholePx = (n: unknown): n is number => Number.isInteger(n) && Math.abs(Number(n)) <= 10_000;

/** A stored pad place: whole px within any screen, or the pad at its key. */
function padPlace(value: unknown): PadPlace {
  const x = field(value, "x");
  const y = field(value, "y");
  const locked = field(value, "locked");
  return wholePx(x) && wholePx(y) ? { x, y, locked: locked === true } : PAD_AT_KEY;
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
 * A stored row as today's bar takes it. A version-1 or version-2 row equal to any default a release shipped was never
 * customized, so it becomes today's default: a bundle could save an older default under a newer version without anyone
 * choosing it (#3139, #3312). Any other version-1 row keeps its order and gains the arrow pad's key at its end where it
 * lacks one, so nobody loses the pad; an empty row stays empty, since its owner removed every key on purpose. A version-3
 * row becomes today's only where it is that version's own default (#5901). Any other later row is taken as stored, so a key
 * removed in Settings stays removed.
 */
function migrated(version: unknown, keys: readonly string[]): readonly string[] {
  if (version === 3) return same(keys, VERSION_3_DEFAULT_KEY_IDS) ? DEFAULT_KEY_IDS : keys;
  if (version !== 1 && version !== 2) return keys;
  if (RETIRED_DEFAULT_KEY_ROWS.some((row) => same(keys, row))) return DEFAULT_KEY_IDS;
  if (version === 2) return keys;
  return keys.length === 0 || keys.includes(PAD_KEY_ID) ? keys : [...keys, PAD_KEY_ID];
}

/**
 * Reads a stored document, version 1 migrated as `fromVersion1` says. Anything unreadable falls back to the defaults, and a field that is missing takes its
 * default while a field that is present but empty stays empty: a person who removed every key keeps an empty bar.
 */
export function reviveSettings(stored: unknown): KeyBarSettings {
  const version = field(stored, "version");
  if (version !== KEYBAR_VERSION && version !== 1 && version !== 2 && version !== 3) return defaultSettings();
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
    pad: padPlace(field(stored, "pad")),
  };
}
