import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import {
  HISTORY_LINES,
  LINE_LOADING_LIMIT_MAX,
  LINE_LOADING_LIMIT_MIN,
  LineLoadingLimitStore,
  parseLineLoadingLimit,
} from "./line-loading-limit.ts";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe("parseLineLoadingLimit", () => {
  test("accepts integers within range and empty string as unset", () => {
    expect(parseLineLoadingLimit("")).toEqual({ ok: true, value: null });
    expect(parseLineLoadingLimit("  ")).toEqual({ ok: true, value: null });
    expect(parseLineLoadingLimit(String(LINE_LOADING_LIMIT_MIN))).toEqual({ ok: true, value: LINE_LOADING_LIMIT_MIN });
    expect(parseLineLoadingLimit("500")).toEqual({ ok: true, value: 500 });
    expect(parseLineLoadingLimit(String(LINE_LOADING_LIMIT_MAX))).toEqual({ ok: true, value: LINE_LOADING_LIMIT_MAX });
  });

  test("rejects non-integers, non-numbers, and out-of-range values", () => {
    expect(parseLineLoadingLimit("-1").ok).toBe(false);
    expect(parseLineLoadingLimit(String(LINE_LOADING_LIMIT_MAX + 1)).ok).toBe(false);
    expect(parseLineLoadingLimit("1.5").ok).toBe(false);
    expect(parseLineLoadingLimit("many").ok).toBe(false);
  });
});

describe("LineLoadingLimitStore", () => {
  test("defaults to HISTORY_LINES when unset", () => {
    const store = new LineLoadingLimitStore(memoryStorage());
    expect(store.value).toBeNull();
    expect(store.effective).toBe(HISTORY_LINES);
  });

  test("persists custom values and resets back to HISTORY_LINES", () => {
    const storage = memoryStorage();
    const store = new LineLoadingLimitStore(storage);
    store.set(500);
    expect(store.value).toBe(500);
    expect(store.effective).toBe(500);
    expect(new LineLoadingLimitStore(storage).effective).toBe(500);

    store.reset();
    expect(store.value).toBeNull();
    expect(store.effective).toBe(HISTORY_LINES);
    expect(new LineLoadingLimitStore(storage).value).toBeNull();
  });

  test("treats setting the default HISTORY_LINES as unset", () => {
    const storage = memoryStorage();
    const store = new LineLoadingLimitStore(storage);
    store.set(500);
    store.set(HISTORY_LINES);
    expect(store.value).toBeNull();
    expect(store.effective).toBe(HISTORY_LINES);
  });
});
