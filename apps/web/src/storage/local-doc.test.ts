import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, test } from "bun:test";
import type { StorageLike } from "./guarded.ts";
import { LocalDocStore } from "./local-doc.ts";

interface Prefs {
  readonly theme: string;
  readonly names: readonly string[];
  readonly size: number;
}
const read = (storage: StorageLike): Prefs => ({
  theme: "day",
  names: [],
  size: 13,
  ...JSON.parse(storage.getItem("prefs") ?? "{}"),
});

/** One browser's storage and the tabs opened on it. */
function browser() {
  const items = new Map<string, string>();
  const state = { reads: true, writes: true };
  const storage: StorageLike = {
    getItem: (key) => (state.reads ? (items.get(key) ?? null) : null),
    setItem: (key, value) => {
      if (state.writes) items.set(key, value);
    },
    removeItem: (key) => void items.delete(key),
  };
  return { state, openTab: () => new LocalDocStore("prefs", read, () => storage), saved: () => read(storage) };
}

test("a choice saved in one tab outlives another tab's next choice, whichever setting that is", () => {
  const { openTab, saved } = browser();
  const [first, second] = [openTab(), openTab()];
  first.update({ theme: "night" });
  second.update(({ names }) => ({ names: [...names, "b"] }));
  first.update(({ names }) => ({ names: [...names, "a"] }));
  expect(saved()).toEqual({ theme: "night", names: ["b", "a"], size: 13 });
  expect(first.value).toEqual(saved());
});

test("readers are told of each change until they leave, and see it when told", () => {
  const { openTab } = browser();
  const tab = openTab();
  const seen: string[] = [];
  const leave = tab.subscribe(() => seen.push(tab.value.theme));
  tab.update({ theme: "night" });
  leave();
  tab.update({ theme: "day" });
  expect(seen).toEqual(["night"]);
});

test("choices storage refuses hold for the session, and are saved later over what another tab wrote meanwhile", () => {
  const { openTab, saved, state } = browser();
  const [first, second] = [openTab(), openTab()];
  state.writes = false;
  first.update({ theme: "night" });
  expect(first.value.theme).toBe("night");
  state.writes = true;
  second.update({ names: ["b"] });
  first.update({ size: 14 });
  expect(saved()).toEqual({ theme: "night", names: ["b"], size: 14 });
  second.update({ theme: "day" });
  first.update({ size: 15 });
  expect(saved()).toEqual({ theme: "day", names: ["b"], size: 15 });
});

test("a read storage refuses later never turns a choice back into its default", () => {
  const { openTab, state } = browser();
  const tab = openTab();
  tab.update({ theme: "night" });
  state.reads = false;
  tab.update({ size: 14 });
  expect(tab.value).toEqual({ theme: "night", names: [], size: 14 });
});

test("an open tab takes a change another tab saved, and no other key's", async () => {
  GlobalRegistrator.register();
  try {
    const { openTab } = browser();
    const [first, second] = [openTab(), openTab()];
    let told = 0;
    second.subscribe(() => (told += 1));
    first.update({ theme: "night" });
    window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(told).toBe(0);
    window.dispatchEvent(new StorageEvent("storage", { key: "prefs" }));
    expect(told).toBe(1);
    expect(second.value.theme).toBe("night");
  } finally {
    await GlobalRegistrator.unregister();
  }
});
