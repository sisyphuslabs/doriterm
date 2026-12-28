import { expect, test } from "bun:test";
import { memoryStore } from "../storage/idb.ts";
import { documentsOver } from "../storage/document-store.test-support.ts";
import { addPack, moveKey, removeKey } from "./operations.ts";
import { defaultSettings, KEYBAR_VERSION } from "./settings.ts";
import { KeyBarStore, NewerKeyBarError } from "./store.ts";

test("a change is stored and a new store on the same device reads it back", async () => {
  const storage = memoryStore();
  const store = new KeyBarStore(storage);
  await store.loaded;
  expect(store.settings).toEqual(defaultSettings());
  await store.update((current) => addPack(current, "tmux"));
  expect(store.settings.packs).toEqual(["tmux"]);

  const next = new KeyBarStore(storage);
  await next.loaded;
  expect(next.settings.packs).toEqual(["tmux"]);
  expect(next.settings.activePack).toBe("tmux");
});

test("a change made before the load finishes keeps what was stored", async () => {
  const storage = memoryStore();
  const first = new KeyBarStore(storage);
  await first.loaded;
  await first.update((current) => addPack(current, "navigation"));

  const store = new KeyBarStore(storage);
  const edited = store.update((current) => addPack(current, "tmux"));
  await edited;
  expect(store.settings.packs).toEqual(["navigation", "tmux"]);
});

test("an unchanged document is not written again", async () => {
  const writes: string[] = [];
  const storage = memoryStore();
  const store = new KeyBarStore(
    documentsOver({
      get: (key) => storage.get(key),
      put: async (key, value) => {
        writes.push(key);
        await storage.put(key, value);
      },
    }),
  );
  await store.loaded;
  await store.update((current) => current);
  expect(writes).toEqual([]);
  await store.update((current) => addPack(current, "tmux"));
  expect(writes).toEqual(["key-bar"]);
});

test("a store whose read failed refuses writes, so a stored bar is never overwritten", async () => {
  const store = new KeyBarStore(
    documentsOver({
      get: async () => {
        throw new Error("IndexedDB is not available");
      },
      put: async () => {
        throw new Error("must not be called");
      },
    }),
  );
  await store.loaded;
  expect(store.error?.message).toBe("IndexedDB is not available");
  await store.update((current) => addPack(current, "tmux"));
  expect(store.settings.packs).toEqual([]);
});

test("a change whose save failed is saved when it is made again", async () => {
  const storage = memoryStore();
  let full = true;
  const store = new KeyBarStore(
    documentsOver({
      get: (key) => storage.get(key),
      put: async (key, value) => {
        if (full) throw new Error("the disk is full");
        await storage.put(key, value);
      },
    }),
  );
  await expect(store.update((current) => addPack(current, "tmux"))).rejects.toThrow("the disk is full");
  full = false;
  await store.update((current) => addPack(current, "tmux"));

  const next = new KeyBarStore(storage);
  await next.loaded;
  expect(next.settings.packs).toEqual(["tmux"]);
});

test("a keys bar saved by a newer version is left as it is: this one shows its defaults and saves nothing", async () => {
  const newer = { version: KEYBAR_VERSION + 1, keys: ["esc", "warp"], rows: 2 };
  const storage = memoryStore();
  await storage.put("key-bar", newer);
  const store = new KeyBarStore(storage);
  await store.update((current) => addPack(current, "tmux"));
  expect(await storage.get("key-bar")).toEqual(newer);
  expect(store.settings).toEqual(defaultSettings());
  expect(store.error).toBeInstanceOf(NewerKeyBarError);
});

test("a newer version that saves while this page is open is not written over by the page's next change", async () => {
  const newer = { version: KEYBAR_VERSION + 1, keys: ["esc", "warp"] };
  const storage = memoryStore();
  const store = new KeyBarStore(storage);
  await store.loaded;
  await storage.put("key-bar", newer);
  await expect(store.update((current) => addPack(current, "tmux"))).rejects.toBeInstanceOf(NewerKeyBarError);
  expect(await storage.get("key-bar")).toEqual(newer);
});

test("keys and packs this version does not know stay stored where they were, and are not shown here", async () => {
  const newer = {
    ...defaultSettings(),
    keys: ["warp", "esc", "ctrl", "beam", "tab"],
    packs: ["tmux", "zellij"],
    rows: 2,
  };
  const storage = memoryStore();
  await storage.put("key-bar", newer);
  const store = new KeyBarStore(storage);
  await store.loaded;
  expect(store.settings.keys).toEqual(["esc", "ctrl", "tab"]);
  await store.update((current) => moveKey(current, "tab", 0));
  expect(await storage.get("key-bar")).toEqual({ ...newer, keys: ["warp", "tab", "esc", "ctrl", "beam"] });
  // The key one of them followed is removed: it takes that key's place.
  await store.update((current) => removeKey(current, "ctrl"));
  expect(await storage.get("key-bar")).toEqual({ ...newer, keys: ["warp", "tab", "esc", "beam"] });
  expect(store.settings.keys).toEqual(["tab", "esc"]);
});

test("a row of an older version leaves behind the keys no version has any more", async () => {
  const storage = memoryStore();
  await storage.put("key-bar", { version: 2, keys: ["esc", "gone", "tab"], packs: [] });
  const store = new KeyBarStore(storage);
  await store.update((current) => addPack(current, "tmux"));
  expect(await storage.get("key-bar")).toMatchObject({ version: KEYBAR_VERSION, keys: ["esc", "tab"] });
});
