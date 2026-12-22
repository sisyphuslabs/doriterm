import { describe, expect, test } from "bun:test";
import { base64urlDecode, sealHybrid } from "@doriface/crypto";
import { type DeviceKey, splitRecipient } from "@doriface/vault";
import { recipientOf, seal } from "typevault/core";
import { memoryStore, type KeyValueStore } from "../storage/idb.ts";
import { loadVaultKey } from "./vault-key.ts";

const message = new TextEncoder().encode("tier key");

/** `message` opened from a version 1 (age) and a version 2 (hybrid) wrap sealed to `recipient`. */
const opensBoth = async (key: DeviceKey, recipient: string): Promise<void> => {
  const { recipient: age, hybrid = "" } = splitRecipient(recipient);
  expect(await key.unseal(await seal([age], message))).toEqual(message);
  expect(await key.unseal(sealHybrid(base64urlDecode(hybrid), message))).toEqual(message);
};

describe("the browser's vault key", () => {
  test("is a non-extractable CryptoKey kept across loads, and opens what is sealed to its recipient", async () => {
    const storage = memoryStore();
    const key = await loadVaultKey(storage, globalThis.crypto.subtle);
    expect(key.protection).toBe("non-extractable");
    const stored: unknown = await storage.get("vault-key");
    const privateKey: unknown = Reflect.get(Object(stored), "privateKey");
    expect(privateKey instanceof CryptoKey && privateKey.extractable).toBe(false);
    const half: unknown = Reflect.get(Object(await storage.get("vault-key-hybrid")), "x25519");
    const hybridKey: unknown = Reflect.get(Object(half), "privateKey");
    expect(hybridKey instanceof CryptoKey && hybridKey.extractable).toBe(false);

    const again = await loadVaultKey(storage, globalThis.crypto.subtle);
    expect(again.recipient).toBe(key.recipient);
    await opensBoth(again, key.recipient);
  });

  test("a browser from before hybrid wraps keeps its age key and gets a hybrid one beside it (#3404)", async () => {
    const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]);
    if (!("privateKey" in pair)) throw new Error("expected a key pair");
    const storage = memoryStore();
    await storage.put("vault-key", { kind: "webcrypto", privateKey: pair.privateKey });
    const key = await loadVaultKey(storage, globalThis.crypto.subtle);
    expect(splitRecipient(key.recipient).recipient).toBe(await recipientOf(pair.privateKey));
    await opensBoth(key, key.recipient);
    expect((await loadVaultKey(storage, globalThis.crypto.subtle)).recipient).toBe(key.recipient);
  });

  test("a store that refuses to clone a CryptoKey keeps the identity as text and says it is unprotected", async () => {
    const backing = memoryStore();
    const refusing: KeyValueStore = {
      get: (name) => backing.get(name),
      put: (name, value) => {
        if (Reflect.get(Object(value), "privateKey") instanceof CryptoKey)
          throw new DOMException("The object can not be cloned.", "DataCloneError");
        return backing.put(name, value);
      },
    };
    const key = await loadVaultKey(refusing, globalThis.crypto.subtle);
    expect(key.protection).toBe("unprotected");
    const again = await loadVaultKey(refusing, globalThis.crypto.subtle);
    expect(again.recipient).toBe(key.recipient);
    await opensBoth(again, key.recipient);
  });
});
