import { expect, test } from "bun:test";
import { DeviceDocStore } from "./device-doc.ts";
import { documentsOver } from "./document-store.test-support.ts";

type Doc = readonly string[];
const add =
  (word: string) =>
  (doc: Doc): Doc =>
    doc.includes(word) ? doc : [...doc, word];

const refuses = (doc: Doc): Doc => {
  if (doc.includes("forbids")) throw new Error("not on this document");
  return [...doc, "refused"];
};

/** What is stored, as words; a document marked newer must not be written over. */
const read = (stored: unknown): Doc => {
  if (stored === "newer") throw new Error("saved by a newer version");
  return Array.isArray(stored) ? stored.map(String) : [];
};

/** A store of words over `stored`; a save fails while `full` is set. */
function words(stored: Doc) {
  const disk = { full: false, held: stored, saves: [] as Doc[] };
  const store = new DeviceDocStore<Doc>(
    documentsOver({
      get: async () => disk.held,
      put: async (_key, value) => {
        if (disk.full) throw new Error("the disk is full");
        disk.held = read(value);
        disk.saves.push(disk.held);
      },
    }),
    "words",
    { initial: [], read, write: (doc) => doc },
  );
  return { store, disk };
}

test("changes made before the load finishes apply in order on top of what was stored", async () => {
  const { store, disk } = words(["stored"]);
  await Promise.all([store.update(add("first")), store.update(add("second"))]);
  expect(store.value).toEqual(["stored", "first", "second"]);
  expect(disk.saves).toEqual([
    ["stored", "first"],
    ["stored", "first", "second"],
  ]);
});

test("a failed load tells its subscribers, settles, and lets no change through", async () => {
  const saves: Doc[] = [];
  const store = new DeviceDocStore<Doc>(
    documentsOver({
      get: async () => {
        throw new Error("the read failed");
      },
      put: async (_key, value) => void saves.push(read(value)),
    }),
    "words",
    { initial: [], read, write: (doc) => doc },
  );
  const told: (string | undefined)[] = [];
  store.subscribe(() => told.push(store.error?.message));
  await store.loaded;
  await store.update(add("lost"));
  expect(told).toEqual(["the read failed"]);
  expect(store.value).toEqual([]);
  expect(saves).toEqual([]);
});

test("a failed save rejects its own change only: the value stays, and the next change is saved with it", async () => {
  const { store, disk } = words([]);
  disk.full = true;
  const failed = store.update(add("first"));
  await expect(failed).rejects.toThrow("the disk is full");
  expect(store.value).toEqual(["first"]);
  expect(store.error).toBeNull();
  disk.full = false;
  await store.update(add("second"));
  expect(disk.saves).toEqual([["first", "second"]]);
});

test("a change that changes nothing is written only while storage is behind", async () => {
  const { store, disk } = words(["stored"]);
  await store.update(add("stored"));
  expect(disk.saves).toEqual([]);
  disk.full = true;
  await expect(store.update(add("new"))).rejects.toThrow("the disk is full");
  disk.full = false;
  await store.update(add("new"));
  await store.update(add("new"));
  expect(disk.saves).toEqual([["stored", "new"]]);
});

test("a subscriber hears of the load and of each change until it leaves", async () => {
  const { store } = words(["stored"]);
  const heard: Doc[] = [];
  const leave = store.subscribe(() => heard.push(store.value));
  await store.update(add("first"));
  leave();
  await store.update(add("second"));
  expect(heard).toEqual([["stored"], ["stored", "first"]]);
});

test("another window's words stay, show here with the next change, and outlive a failed save", async () => {
  const { store, disk } = words(["stored"]);
  await store.loaded;
  disk.held = ["stored", "other window"];
  await store.update(add("mine"));
  expect(store.value).toEqual(["stored", "other window", "mine"]);

  disk.full = true;
  await expect(store.update(add("kept"))).rejects.toThrow("the disk is full");
  disk.full = false;
  disk.held = ["other window again"];
  await store.update(add("last"));
  expect(disk.held).toEqual(["other window again", "kept", "last"]);
  expect(store.value).toEqual(disk.held);
});

test("a document a newer version saved meanwhile is not written over, and says why", async () => {
  const saves: unknown[] = [];
  let held: unknown = ["stored"];
  const store = new DeviceDocStore<Doc>(
    documentsOver({ get: async () => held, put: async (_key, value) => void saves.push(value) }),
    "words",
    { initial: [], read, write: (doc) => doc },
  );
  await store.loaded;
  held = "newer";
  await expect(store.update(add("mine"))).rejects.toThrow("saved by a newer version");
  expect(store.error?.message).toBe("saved by a newer version");
  await store.update(add("later"));
  expect(saves).toEqual([]);
});

test("a change that cannot be made on what another window saved is dropped, not tried with every later save", async () => {
  const { store, disk } = words(["stored"]);
  await store.loaded;
  disk.held = ["forbids"];
  await expect(store.update(refuses)).rejects.toThrow("not on this document");
  expect(store.value).toEqual(["forbids"]);
  await store.update(add("mine"));
  expect(disk.held).toEqual(["forbids", "mine"]);
});
