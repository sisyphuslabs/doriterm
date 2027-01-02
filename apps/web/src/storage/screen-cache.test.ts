import { describe, expect, test } from "bun:test";
import { type KeyValueStore, memoryStore } from "./idb.ts";
import { type CachedScreen, evicted, ScreenCache, TAIL_LINES } from "./screen-cache.ts";
import { forgetScreenCache, SCREEN_CACHE_KEY, withScreenCacheLock } from "./screen-cache-key.ts";
import { memoryRecords } from "./screen-records.test-support.ts";

const screen = (text: string, tail: readonly string[] = []): CachedScreen => ({
  cols: 80,
  rows: 24,
  tail,
  screen: text,
  cursor: { row: 0, col: 0, visible: true },
});

describe("the screen cache (#3232)", () => {
  test("a page opened later reads what an earlier one wrote", async () => {
    const storage = memoryStore();
    const { records } = memoryRecords();
    await new ScreenCache({ storage, records }).writeScreen("host", "t1", screen("$ ls", ["before"]));
    const later = new ScreenCache({ storage, records });
    expect(await later.readScreen("host", "t1")).toEqual(screen("$ ls", ["before"]));
    expect(await later.readScreen("other-host", "t1")).toBeUndefined();
  });

  test("what is stored is sealed, with a new nonce each time and a key that cannot be exported", async () => {
    const storage = memoryStore();
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage, records });
    const nonces: string[] = [];
    /* oxlint-disable no-await-in-loop -- each write replaces the one before it */
    for (let turn = 0; turn < 3; turn += 1) {
      await cache.writeScreen("host", "t1", screen("secret-token"));
      const [stored] = held.values();
      if (stored === undefined) throw new Error("nothing was stored");
      expect(new TextDecoder().decode(stored.record.data)).not.toContain("secret-token");
      expect(stored.record.iv).toHaveLength(12);
      nonces.push(stored.record.iv.toHex());
    }
    /* oxlint-enable no-await-in-loop */
    expect(new Set(nonces).size).toBe(3);
    const kept: unknown = await storage.get(SCREEN_CACHE_KEY);
    const key: unknown = typeof kept === "object" && kept !== null ? Reflect.get(kept, "key") : undefined;
    if (!(key instanceof CryptoKey)) throw new Error("no key was stored");
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
  });

  test("a record put under another terminal's name does not open", async () => {
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: memoryStore(), records });
    await cache.writeScreen("host", "t1", screen("one"));
    await cache.writeScreen("host", "t2", screen("two"));
    const [first, second] = [...held.keys()];
    const moved = held.get(first ?? "");
    if (moved === undefined || second === undefined) throw new Error("two records were expected");
    held.set(second, moved);
    expect(await cache.readScreen("host", "t2")).toBeUndefined();
    expect(await cache.readScreen("host", "t1")).toEqual(screen("one"));
  });

  test("keeps the last lines above the screen", async () => {
    const cache = new ScreenCache({ storage: memoryStore(), records: memoryRecords().records });
    const lines = Array.from({ length: TAIL_LINES + 50 }, (_, index) => `line ${index}`);
    await cache.writeScreen("host", "t1", screen("$", lines));
    expect((await cache.readScreen("host", "t1"))?.tail).toEqual(lines.slice(50));
  });

  test("over the size limit, the terminals shown longest ago go first", async () => {
    const { records } = memoryRecords();
    const cache = new ScreenCache({ storage: memoryStore(), records, maxBytes: 2800 });
    await cache.writeScreen("host", "old", screen("a".repeat(1000)), 1);
    await cache.writeScreen("host", "older-host", screen("b".repeat(1000)), 2);
    await cache.writeScreen("host", "old", screen("c".repeat(1000)), 3);
    await cache.writeScreen("host", "new", screen("d".repeat(1000)), 4);
    expect(await cache.readScreen("host", "older-host")).toBeUndefined();
    expect((await cache.readScreen("host", "old"))?.screen).toStartWith("c");
    expect((await cache.readScreen("host", "new"))?.screen).toStartWith("d");
  });

  test("a workspace counts towards the limit, and goes by its time like a screen", async () => {
    const cache = new ScreenCache({ storage: memoryStore(), records: memoryRecords().records, maxBytes: 2800 });
    await cache.writeScreen("host", "t1", screen("a".repeat(1000)), 1);
    expect(await cache.writeWorkspace("host", { text: "w".repeat(1000) }, 2)).toBe(true);
    await cache.writeScreen("host", "t2", screen("b".repeat(1000)), 3);
    expect(await cache.readScreen("host", "t1")).toBeUndefined();
    expect(await cache.readWorkspace<object>("host")).toBeDefined();
    await cache.writeScreen("host", "t3", screen("c".repeat(1000)), 4);
    expect(await cache.readWorkspace<object>("host")).toBeUndefined();
  });

  test("without Web Locks writes and a forget still run in the order asked for", async () => {
    const order: string[] = [];
    const slow = Promise.withResolvers<void>();
    const first = withScreenCacheLock(async () => {
      await slow.promise;
      order.push("write");
    });
    const second = withScreenCacheLock(async () => void order.push("forget"));
    slow.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["write", "forget"]);
  });

  test("a write that fails says so", async () => {
    const { records } = memoryRecords();
    const full = { ...records, put: () => Promise.reject(new DOMException("full", "QuotaExceededError")) };
    const cache = new ScreenCache({ storage: memoryStore(), records: full });
    expect(await cache.writeWorkspace("host", {})).toBe(false);
  });

  test("a screen larger than the whole limit is not stored, and evicts nothing but its own older copy", async () => {
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: memoryStore(), records, maxBytes: 2800 });
    await cache.writeScreen("host", "t1", screen("small"));
    await cache.writeScreen("host", "t2", screen("small"));
    await cache.writeScreen("host", "t2", screen("x".repeat(3000)));
    expect(held.size).toBe(1);
    expect(await cache.readScreen("host", "t1")).toEqual(screen("small"));
  });

  test("a terminal that ended is removed alone", async () => {
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: memoryStore(), records });
    await cache.writeScreen("host", "t1", screen("one"));
    await cache.writeScreen("host", "t2", screen("two"));
    await cache.removeScreens("host", (address) => address === "t1");
    expect(held.size).toBe(1);
    expect(await cache.readScreen("host", "t2")).toEqual(screen("two"));
  });

  test("a workspace is kept by the machine dialled for it, and ended terminals do not touch it", async () => {
    const cache = new ScreenCache({ storage: memoryStore(), records: memoryRecords().records });
    await cache.writeWorkspace("host", { tabs: 2 });
    await cache.writeScreen("host", "t1", screen("one"));
    await cache.removeScreens("host", () => true);
    expect(await cache.readWorkspace<object>("host")).toEqual({ tabs: 2 });
    expect(await cache.readScreen("host", "t1")).toBeUndefined();
  });

  test("once forgotten, nothing left behind opens and a page still open writes nothing more", async () => {
    const storage = memoryStore();
    // These records survive the forget, as when the browser could not delete them.
    const { held, records } = memoryRecords();
    const open = new ScreenCache({ storage, records });
    await open.writeScreen("host", "t1", screen("one"));
    await forgetScreenCache(storage);
    await open.writeScreen("host", "t2", screen("two"));
    expect(held.size).toBe(1);
    expect(await storage.get(SCREEN_CACHE_KEY)).toBeUndefined();
    const joinedAgain = new ScreenCache({ storage, records });
    await joinedAgain.writeScreen("host", "t3", screen("three"));
    expect(await joinedAgain.readScreen("host", "t1")).toBeUndefined();
    expect(await joinedAgain.readScreen("host", "t3")).toEqual(screen("three"));
    await open.writeScreen("host", "t4", screen("four"));
    expect(held.size).toBe(2);
  });
});

/** A store that hands back what `answer` makes of each value. */
const giving = (answer: (stored: unknown) => unknown): KeyValueStore => {
  const storage = memoryStore();
  return { get: async (key) => answer(await storage.get(key)), put: storage.put };
};
const refusal = (): never => {
  throw new DOMException("cannot clone", "DataCloneError");
};

describe("a browser that cannot keep the key stores no screen", () => {
  const stores: readonly (readonly [string, () => KeyValueStore])[] = [
    ["it comes back as null", () => giving((stored) => (stored === undefined ? undefined : null))],
    ["reading it is refused", () => giving((stored) => (stored === undefined ? undefined : refusal()))],
    [
      "storing it is refused",
      () => ({ get: async () => undefined, put: async (_, value) => (value ? refusal() : undefined) }),
    ],
  ];
  test.each(stores)("%s", async (_, make) => {
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: make(), records });
    await cache.writeScreen("host", "t1", screen("one"));
    await cache.writeScreen("host", "t1", screen("one"));
    expect(held.size).toBe(0);
    expect(await cache.readScreen("host", "t1")).toBeUndefined();
  });

  test("no WebCrypto", async () => {
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: memoryStore(), records, subtle: null });
    await cache.writeScreen("host", "t1", screen("one"));
    expect(held.size).toBe(0);
  });

  test("a key the browser will not hand back now is left where it is (#4735)", async () => {
    const storage = memoryStore();
    await storage.put(SCREEN_CACHE_KEY, null);
    const { held, records } = memoryRecords();
    await new ScreenCache({ storage, records }).writeScreen("host", "t1", screen("one"));
    expect(held.size).toBe(0);
    expect(await storage.get(SCREEN_CACHE_KEY)).toBeNull();
  });

  test("once the device is unlocked, the same page keeps screens again", async () => {
    const storage = memoryStore();
    let locked = false;
    const keys: KeyValueStore = { get: async (key) => (locked ? null : storage.get(key)), put: storage.put };
    const { held, records } = memoryRecords();
    const cache = new ScreenCache({ storage: keys, records });
    await cache.writeScreen("host", "t1", screen("one"));
    locked = true;
    await cache.writeScreen("host", "t2", screen("two"));
    expect(held.size).toBe(1);
    locked = false;
    await cache.writeScreen("host", "t2", screen("two"));
    expect(await cache.readScreen("host", "t1")).toEqual(screen("one"));
    expect(await cache.readScreen("host", "t2")).toEqual(screen("two"));
  });
});

test("evicts only as many as it takes", () => {
  const entries = [30, 10, 20].map((shownAt) => ({ name: String(shownAt), bytes: 10, shownAt }));
  expect(evicted(entries, 30)).toEqual([]);
  expect(evicted(entries, 20)).toEqual(["10"]);
  expect(evicted(entries, 5)).toEqual(["10", "20", "30"]);
});
