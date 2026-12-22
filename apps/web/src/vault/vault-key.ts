import {
  generateKeyPair,
  generateWebCryptoStaticKey,
  generateX25519,
  rawStaticKey,
  type StaticKey,
  webCryptoStaticKey,
  x25519FromSecret,
} from "@doriface/crypto";
import { type DeviceKey, deviceKeyOf, KEM_SEED_BYTES } from "@doriface/vault";
import { generateSecretKey } from "typevault/core";
import { keepsStoredKeys } from "../connection/device-key.ts";
import type { KeyValueStore } from "../storage/idb.ts";

const KEY = "vault-key";
const HYBRID_KEY = "vault-key-hybrid";
const LOCK = "doriface-vault-key";
const ALGORITHM = { name: "X25519" } as const;

type StoredWebCrypto = { readonly kind: "webcrypto"; readonly privateKey: CryptoKey };
/** Only where this browser's storage cannot keep a CryptoKey (WebKit, #1329/#1634): an age identity string. */
type StoredText = { readonly kind: "text"; readonly identity: string };

function storedOf(value: unknown): StoredWebCrypto | StoredText | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const kind: unknown = Reflect.get(value, "kind");
  const privateKey: unknown = Reflect.get(value, "privateKey");
  const identity: unknown = Reflect.get(value, "identity");
  if (kind === "webcrypto" && privateKey instanceof CryptoKey) return { kind, privateKey };
  if (kind === "text" && typeof identity === "string" && identity.startsWith("AGE-SECRET-KEY-1"))
    return { kind, identity };
  return undefined;
}

/**
 * The hybrid key version 2 wraps are sealed to (#3404), beside the age key above: an X25519 key kept as that one is, and
 * an ML-KEM-768 seed, which no WebCrypto can hold, as bytes. Opening a wrap takes both.
 */
type StoredHybrid = {
  readonly kemSeed: Uint8Array;
  readonly x25519:
    | { readonly kind: "webcrypto"; readonly privateKey: CryptoKey; readonly publicKey: Uint8Array }
    | { readonly kind: "raw"; readonly privateKey: Uint8Array };
};

function hybridOf(value: unknown): StoredHybrid | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const kemSeed: unknown = Reflect.get(value, "kemSeed");
  const half: unknown = Reflect.get(value, "x25519");
  if (!(kemSeed instanceof Uint8Array) || kemSeed.length !== KEM_SEED_BYTES) return undefined;
  if (typeof half !== "object" || half === null) return undefined;
  const kind: unknown = Reflect.get(half, "kind");
  const privateKey: unknown = Reflect.get(half, "privateKey");
  const publicKey: unknown = Reflect.get(half, "publicKey");
  if (kind === "webcrypto" && privateKey instanceof CryptoKey && publicKey instanceof Uint8Array)
    return { kemSeed, x25519: { kind, privateKey, publicKey } };
  if (kind === "raw" && privateKey instanceof Uint8Array && privateKey.length === 32)
    return { kemSeed, x25519: { kind, privateKey } };
  return undefined;
}

const staticKeyOf = ({ x25519 }: StoredHybrid): StaticKey =>
  x25519.kind === "webcrypto"
    ? webCryptoStaticKey(x25519.privateKey, x25519.publicKey)
    : rawStaticKey(x25519FromSecret(x25519.privateKey));

async function createHybrid(storage: KeyValueStore, kind: "webcrypto" | "raw"): Promise<StoredHybrid> {
  const kemSeed = crypto.getRandomValues(new Uint8Array(KEM_SEED_BYTES));
  let x25519: StoredHybrid["x25519"] = { kind: "raw", privateKey: generateX25519().secretKey };
  if (kind === "webcrypto") {
    const { privateKey, staticKey } = await generateWebCryptoStaticKey();
    x25519 = { kind, privateKey, publicKey: staticKey.publicKey };
  }
  const stored: StoredHybrid = { kemSeed, x25519 };
  await storage.put(HYBRID_KEY, stored);
  return stored;
}

/** One tab at a time, so a second tab's worker reads the key the first one created instead of replacing it. */
async function locked<T>(action: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks === undefined ? action() : locks.request(LOCK, action);
}

async function create(storage: KeyValueStore, subtle: SubtleCrypto | null): Promise<StoredWebCrypto | StoredText> {
  if (subtle !== null && (await keepsStoredKeys(storage, subtle))) {
    const { privateKey } = await generateKeyPair(subtle, ALGORITHM, ["deriveBits"]);
    const stored: StoredWebCrypto = { kind: "webcrypto", privateKey };
    await storage.put(KEY, stored);
    return stored;
  }
  const { identity } = await generateSecretKey({ kind: "member", name: "vault" });
  const stored: StoredText = { kind: "text", identity };
  await storage.put(KEY, stored);
  return stored;
}

/**
 * This browser's vault key: a non-extractable X25519 CryptoKey in IndexedDB, generated on first use, so script can use
 * it but never read it. It is loaded only in the vault worker, with the tier keys it opens (vault-worker.ts). A browser that had
 * only this key gets a hybrid key beside it on its next load (#3404). It is a key apart from the device's Noise key: a vault key may be replaced without re-pairing, and the Noise key never decrypts stored data.
 */
export const loadVaultKey = (storage: KeyValueStore, subtle: SubtleCrypto | null): Promise<DeviceKey> =>
  locked(async () => {
    const stored = storedOf(await storage.get(KEY)) ?? (await create(storage, subtle));
    const kind = stored.kind === "webcrypto" ? "webcrypto" : "raw";
    const hybrid = hybridOf(await storage.get(HYBRID_KEY)) ?? (await createHybrid(storage, kind));
    return deviceKeyOf({
      identity: stored.kind === "webcrypto" ? stored.privateKey : stored.identity,
      x25519: staticKeyOf(hybrid),
      kemSeed: hybrid.kemSeed,
      protection: stored.kind === "webcrypto" ? "non-extractable" : "unprotected",
    });
  });
