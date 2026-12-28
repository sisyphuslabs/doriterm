import { afterEach, expect, test } from "bun:test";
import { LAYOUT_KEY, loadLayout } from "./layout.ts";
import { layoutStore } from "./layout-store.ts";

const before = Reflect.get(globalThis, "localStorage");
afterEach(() => void Reflect.set(globalThis, "localStorage", before));

test("a change is saved before anyone hears of it, so a listener reads the new layout from storage", () => {
  const stored = new Map<string, string>();
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  const rail = !layoutStore.value.rail;
  const seen: boolean[] = [];
  const stop = layoutStore.subscribe(() => seen.push(loadLayout().rail));
  layoutStore.update({ rail });
  stop();
  expect(seen).toEqual([rail]);
  expect(stored.has(LAYOUT_KEY)).toBe(true);
});
