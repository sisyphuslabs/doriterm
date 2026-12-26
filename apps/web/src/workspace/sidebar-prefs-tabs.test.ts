import { describe, expect, test } from "bun:test";
import { loadSidebarPrefs, SIDEBAR_KEY } from "./sidebar-prefs.ts";
import type { StorageLike } from "../storage/guarded.ts";
import { LocalDocStore } from "../storage/local-doc.ts";

/** One browser's localStorage, shared by every tab opened on it; `refuses` makes it drop writes, as a full one does. */
function sharedStorage(initial: object) {
  const items = new Map([[SIDEBAR_KEY, JSON.stringify(initial)]]);
  const state = { refuses: false };
  const storage: StorageLike = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      if (!state.refuses) items.set(key, value);
    },
    removeItem: (key) => void items.delete(key),
  };
  return { state, storage, openTab: () => new LocalDocStore(SIDEBAR_KEY, loadSidebarPrefs, () => storage) };
}

describe("two open tabs share the saved sidebar prefs (#2602)", () => {
  test("a colour one tab removed is not back after the other saves a colour, and that colour is kept", () => {
    const { storage, openTab } = sharedStorage({ colors: { "space:m/s1": "teal", "space:m/s2": "blue" } });
    const [a, b] = [openTab(), openTab()];
    a.update(() => ({ colors: { "space:m/s2": "blue" } }));
    b.update(({ colors }) => ({ colors: { ...colors, "space:m/s3": "orange" } }));
    expect(loadSidebarPrefs(storage).colors).toEqual({ "space:m/s2": "blue", "space:m/s3": "orange" });
    expect(b.value.colors).toEqual({ "space:m/s2": "blue", "space:m/s3": "orange" });
  });

  test("saving one pref leaves the others as another tab last saved them", () => {
    const { storage, openTab } = sharedStorage({ sort: "status", collapsed: ["m1"], folded: ["w1:p1"] });
    const [a, b] = [openTab(), openTab()];
    a.update(() => ({ sort: "space", collapsed: [] }));
    b.update(({ folded }) => ({ folded: [...folded, "w1:p2"] }));
    expect(loadSidebarPrefs(storage)).toEqual({
      sort: "space",
      colors: {},
      collapsed: [],
      folded: ["w1:p1", "w1:p2"],
    });
  });

  test("a tab whose writes storage drops keeps its own choices, and saves them once storage takes them", () => {
    const { state, storage, openTab } = sharedStorage({});
    const tab = openTab();
    state.refuses = true;
    tab.update(() => ({ sort: "space" }));
    tab.update(() => ({ collapsed: ["m1"] }));
    expect(tab.value).toEqual({ sort: "space", colors: {}, collapsed: ["m1"], folded: [] });
    state.refuses = false;
    tab.update(() => ({ folded: ["w1:p1"] }));
    expect(loadSidebarPrefs(storage)).toEqual(tab.value);
    expect(tab.value.sort).toBe("space");
  });
});
