import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateX25519, rawStaticKey, x25519FromSecret } from "@doriface/crypto";
import { type DeviceKey, deviceKeyOf, KEM_SEED_BYTES } from "@doriface/vault";
import { generateSecretKey } from "typevault/core";

/** Electron's safeStorage as this module uses it: Keychain on macOS, DPAPI on Windows, Secret Service on Linux. */
export interface KeyStore {
  available(): boolean;
  /** `basic_text` (Linux, no keyring) encrypts with a constant key: it protects nothing. */
  backend(): string;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

const FILE = "vault-key";
const HYBRID_FILE = "vault-key-hybrid";
const X25519_BYTES = 32;

/** The secret in `path`, or `create`'s, written there first as OS key store ciphertext in an owner-only file. */
async function storedSecret(path: string, store: KeyStore, create: () => Promise<string>): Promise<string> {
  if (existsSync(path)) {
    try {
      return store.decrypt(readFileSync(path));
    } catch (cause) {
      throw new Error("cannot open the vault key with this computer's key store", { cause });
    }
  }
  const secret = await create();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.tmp`, store.encrypt(secret), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
  return secret;
}

/** The hybrid key version 2 wraps are sealed to (#3404), as base64: an X25519 secret, then an ML-KEM-768 seed. */
const newHybrid = async (): Promise<string> =>
  Buffer.concat([generateX25519().secretKey, crypto.getRandomValues(new Uint8Array(KEM_SEED_BYTES))]).toString(
    "base64",
  );

/**
 * This computer's vault key: an age X25519 identity and, beside it, a hybrid key a computer that had only the first
 * gets on its next launch. Both are on disk only as OS key store ciphertext (owner-only files), opened once per launch into this process's memory and never handed to the page. A copy of the file without this user's
 * login (Keychain, DPAPI) opens nothing. Without a real OS key store (none, or Linux's constant-key `basic_text`) it
 * refuses rather than write the key in the clear.
 */
export async function openVaultKey(dir: string, store: KeyStore): Promise<DeviceKey> {
  if (!store.available() || store.backend() === "basic_text")
    throw new Error("no OS key store is available to hold the vault key");
  const identity = await storedSecret(join(dir, FILE), store, async () => {
    const created = await generateSecretKey({ kind: "member", name: "vault" });
    return created.identity;
  });
  if (!identity.startsWith("AGE-SECRET-KEY-1")) throw new Error("cannot open the vault key: it is not an age key");
  const hybrid = new Uint8Array(Buffer.from(await storedSecret(join(dir, HYBRID_FILE), store, newHybrid), "base64"));
  if (hybrid.length !== X25519_BYTES + KEM_SEED_BYTES)
    throw new Error("cannot open the vault key: its hybrid half is not a key");
  return deviceKeyOf({
    identity,
    x25519: rawStaticKey(x25519FromSecret(hybrid.subarray(0, X25519_BYTES))),
    kemSeed: hybrid.subarray(X25519_BYTES),
    protection: "os-keystore",
  });
}
