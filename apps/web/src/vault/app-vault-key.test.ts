import { base64urlEncode, x25519FromSecret } from "@doriface/crypto";
import { bech32 } from "@scure/base";
import { expect, test } from "bun:test";
import { seal } from "typevault/core";
import { type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { keepKeysIn, KeysLockedError, KeyVault } from "../storage/key-vault.ts";
import { appVaultKey, openVaultWorker, VAULT_KEY } from "./app-vault-key.ts";
import type { Port } from "./vault-channel.ts";
import { deviceKeyOfApp, loadVaultKey, serveVault } from "./vault-key.ts";

const message = new TextEncoder().encode("tier key");

/** A phone whose app keeps keys, over a page store that records each value written to it. */
function phone() {
  const sealed = new Map<string, string>();
  const written: unknown[] = [];
  const held = memoryStore();
  const page: KeyValueStore = {
    get: held.get,
    put: (key, value) => {
      written.push(value);
      return held.put(key, value);
    },
  };
  const vault = new KeyVault({
    unlock: async () => ({ unlocked: true, keys: Object.fromEntries(sealed) }),
    save: async ({ name, key }) => void sealed.set(name, key),
    remove: async ({ name }) => void sealed.delete(name),
  });
  keepKeysIn(page, vault);
  return { sealed, written, page, vault };
}

test("in the apps the vault key is kept by the app and never written to the page's storage (#707)", async () => {
  const { sealed, written, page, vault } = phone();
  await expect(appVaultKey(page)).rejects.toBeInstanceOf(KeysLockedError);
  await vault.unlock();
  const first = await appVaultKey(page);
  if (first === undefined) throw new Error("the app gave no vault key");
  expect([...sealed]).toEqual([[VAULT_KEY, base64urlEncode(first)]]);
  expect(written.filter((value) => value != null)).toEqual([]);
  expect(await appVaultKey(page)).toEqual(first);
});

test("a vault key an earlier release left in the page's storage is replaced and deleted, never moved (#707)", async () => {
  const { page, vault } = phone();
  const old = await loadVaultKey(page, null);
  await vault.unlock();
  const key = await appVaultKey(page);
  if (key === undefined) throw new Error("the app gave no vault key");
  expect((await deviceKeyOfApp(key)).recipient).not.toBe(old.recipient);
  expect(await page.get(VAULT_KEY)).toBeUndefined();
});

/** The page's end of a real vault worker over a message channel, and what that worker read from the page's storage. */
function workerOn(page: KeyValueStore) {
  const { port1, port2 } = new MessageChannel();
  const read: string[] = [];
  let started = 0;
  const start = (): Port => {
    started += 1;
    port1.start();
    port2.start();
    const storage: KeyValueStore = {
      get: (key) => {
        read.push(key);
        return page.get(key);
      },
      put: page.put,
    };
    serveVault(port2, storage, null);
    return port1;
  };
  const close = (): void => {
    port1.close();
    port2.close();
  };
  return { start, read, started: () => started, close };
}

test("in the apps the worker opens the vault with the app's key and never loads one from the page's storage (#707)", async () => {
  const { page, vault } = phone();
  const worker = workerOn(page);
  await expect(openVaultWorker(page, worker.start)).rejects.toBeInstanceOf(KeysLockedError);
  expect(worker.started()).toBe(0);
  await vault.unlock();
  const holder = await openVaultWorker(page, worker.start);
  const privateKey = await appVaultKey(page);
  if (privateKey === undefined) throw new Error("the app gave no vault key");
  expect(holder.protection).toBe("os-keystore");
  // The age identity holds this very key, not one derived from it.
  expect(x25519FromSecret(privateKey).publicKey).toEqual(bech32.decodeToBytes(holder.recipient).bytes);
  expect(await (await deviceKeyOfApp(privateKey)).unseal(await seal([holder.recipient], message))).toEqual(message);
  expect(worker.read).toEqual([]);
  worker.close();
});

test("in a browser the worker opens the vault with its own key from the page's storage", async () => {
  const page = memoryStore();
  const worker = workerOn(page);
  const holder = await openVaultWorker(page, worker.start);
  const own = await loadVaultKey(page, null);
  expect({ recipient: holder.recipient, protection: holder.protection }).toEqual({
    recipient: own.recipient,
    protection: own.protection,
  });
  expect(worker.read).toContain(VAULT_KEY);
  worker.close();
});
