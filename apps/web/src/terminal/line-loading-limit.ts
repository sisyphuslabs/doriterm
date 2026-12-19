import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

/** Default scrollback lines requested per attach batch. */
export const HISTORY_LINES = 2_000;
export const LINE_LOADING_LIMIT_MIN = 0;
export const LINE_LOADING_LIMIT_MAX = 1_000_000;

const KEY = "doriface.terminal.lineloading-limit";
const NUMBER = /^-?\d+(\.\d+)?$/;

export type ParsedLineLoadingLimit =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly reason: string };

/**
 * Validates user input for the Doriterm-only line loading limit setting.
 * An empty string clears the override back to `HISTORY_LINES`.
 */
export function parseLineLoadingLimit(raw: string): ParsedLineLoadingLimit {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!NUMBER.test(trimmed)) return { ok: false, reason: "expects a number" };
  const value = Number(trimmed);
  if (!Number.isInteger(value)) return { ok: false, reason: "expects a whole number" };
  if (value < LINE_LOADING_LIMIT_MIN || value > LINE_LOADING_LIMIT_MAX) {
    return { ok: false, reason: `expects ${LINE_LOADING_LIMIT_MIN} to ${LINE_LOADING_LIMIT_MAX}` };
  }
  return { ok: true, value };
}

function readStored(storage: StorageLike): number | null {
  const raw = storage.getItem(KEY);
  if (raw === null) return null;
  const parsed = parseLineLoadingLimit(raw);
  return parsed.ok ? parsed.value : null;
}

/**
 * Maximum scrollback lines requested per batch when opening a terminal.
 * A Doriterm setting of this device, not a Ghostty key.
 */
export class LineLoadingLimitStore {
  #value: number | null;
  readonly #storage: StorageLike;
  readonly #listeners = new Set<() => void>();

  constructor(storage: StorageLike = guardedLocalStorage()) {
    this.#storage = storage;
    this.#value = readStored(storage);
  }

  /** The stored override, or `null` when unset. */
  get value(): number | null {
    return this.#value;
  }

  /** The active limit: stored override, or `HISTORY_LINES` when unset. */
  get effective(): number {
    return this.#value ?? HISTORY_LINES;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  set(value: number | null): void {
    const next = value === null || value === HISTORY_LINES ? null : value;
    this.#value = next;
    if (next === null) this.#storage.removeItem(KEY);
    else this.#storage.setItem(KEY, String(next));
    for (const listener of this.#listeners) listener();
  }

  reset(): void {
    this.set(null);
  }
}

export const lineLoadingLimitStore = new LineLoadingLimitStore();

export function useLineLoadingLimit(store: LineLoadingLimitStore = lineLoadingLimitStore): number | null {
  return useSyncExternalStore(store.subscribe, () => store.value);
}
