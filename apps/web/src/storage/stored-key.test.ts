import { describe, expect, test } from "bun:test";
import {
  forgetCachedIdentity,
  hasBrowserIdentity,
  loadBrowserIdentity,
  resetBrowserIdentity,
} from "../mesh/identity.ts";
import { DEFAULT_SLOT, slotKeys } from "../mesh/identity-slots.ts";
import { joinedStore, meshFixture } from "../mesh/mesh-fixture.test-support.ts";
import { type KeyValueStore, memoryStore } from "./idb.ts";
import { storedPublicHalves } from "../mesh/slot-authority.ts";
import { KeyUnreadableError, readStoredKey } from "./stored-key.ts";

const holdsCryptoKey = (value: unknown): boolean =>
  value instanceof CryptoKey || Reflect.get(Object(value), "privateKey") instanceof CryptoKey;

/** A store that, while locked, answers null for every record holding a CryptoKey, as an iPhone does (#4735). */
function lockable() {
  const base = memoryStore();
  const lock = { on: false };
  const storage: KeyValueStore = {
    get: async (key) => {
      const value = await base.get(key);
      return lock.on && holdsCryptoKey(value) ? null : value;
    },
    put: (key, value) => base.put(key, value),
  };
  return { storage, lock };
}

describe("a key the browser will not hand back now (#4735)", () => {
  for (const joined of [true, false]) {
    test(`fails the load and is the same key after the unlock, ${joined ? "in a mesh" : "paired only"}`, async () => {
      const { storage, lock } = lockable();
      if (joined) await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
      const keys = slotKeys(storage, DEFAULT_SLOT);
      const before = await loadBrowserIdentity(keys);
      forgetCachedIdentity(keys);

      lock.on = true;
      await expect(loadBrowserIdentity(keys)).rejects.toBeInstanceOf(KeyUnreadableError);
      await expect(hasBrowserIdentity(keys)).rejects.toBeInstanceOf(KeyUnreadableError);
      await expect(storedPublicHalves(keys)).rejects.toBeInstanceOf(KeyUnreadableError);

      lock.on = false;
      expect((await loadBrowserIdentity(keys)).card.publicKey).toEqual(before.card.publicKey);
    });
  }

  test("a key an earlier release deleted, stored as null, is still a missing key", async () => {
    const { storage } = lockable();
    await loadBrowserIdentity(storage);
    await storage.put("mesh-sign-key", null);
    expect(await hasBrowserIdentity(storage)).toBe(false);
  });

  test("a key that can be read again by the time the probe answers is returned", async () => {
    const { storage, lock } = lockable();
    await loadBrowserIdentity(storage);
    lock.on = true;
    const unlocking: KeyValueStore = {
      get: (key) => storage.get(key),
      put: async (key, value) => {
        lock.on = false;
        await storage.put(key, value);
      },
    };
    expect(await readStoredKey(unlocking, "mesh-sign-key")).toMatchObject({ kind: "webcrypto" });
  });
});

/** A store that refuses to clone any CryptoKey, so keys are kept there as bytes (#1634). */
function refusing(): KeyValueStore {
  const base = memoryStore();
  return {
    get: (key) => base.get(key),
    put: async (key, value) => {
      if (holdsCryptoKey(value)) throw new DOMException("The object can not be cloned.", "DataCloneError");
      await base.put(key, value);
    },
  };
}

describe("a store that keeps no CryptoKey", () => {
  test("makes new keys after its keys were deleted, so a browser that left a mesh can join again", async () => {
    const storage = refusing();
    const before = await loadBrowserIdentity(storage);
    await resetBrowserIdentity(storage);
    expect(await hasBrowserIdentity(storage)).toBe(false);
    expect((await loadBrowserIdentity(storage)).card.publicKey).not.toEqual(before.card.publicKey);
  });

  test("reads an earlier release's null as deleted only while the page is in use", async () => {
    const storage = refusing();
    await storage.put("device-key", null);
    expect(await readStoredKey(storage, "device-key", () => true)).toBeNull();
    await expect(readStoredKey(storage, "device-key", () => false)).rejects.toBeInstanceOf(KeyUnreadableError);
  });
});
