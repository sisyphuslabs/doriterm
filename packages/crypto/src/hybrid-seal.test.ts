import { describe, expect, test } from "bun:test";
import { x25519 } from "@noble/curves/ed25519.js";
import { createHmac } from "node:crypto";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { concatBytes } from "./encoding.ts";
import {
  HYBRID_SEAL_KEY_LENGTH,
  type HybridSealIdentity,
  hybridSealKey,
  isHybridSealed,
  isHybridSealKey,
  openHybrid,
  sealHybrid,
} from "./hybrid-seal.ts";
import { generateX25519 } from "./identity.ts";
import { DecryptError } from "./noise/cipher-state.ts";
import { KEM_CIPHERTEXT_LENGTH, kemDecapsulate, kemKeygen } from "./noise/kem.ts";
import { rawStaticKey } from "./static-key.ts";

const message = new TextEncoder().encode("tier key");
const pairs = () => ({ classical: generateX25519(), kem: kemKeygen() });
const identityOf = ({ classical, kem }: ReturnType<typeof pairs>): HybridSealIdentity => ({
  x25519: rawStaticKey(classical),
  kem,
});
const flip = (sealed: Uint8Array, at: number): Uint8Array => {
  const changed = sealed.slice();
  changed[at] = (changed[at] ?? 0) ^ 1;
  return changed;
};
const KEM_AT = 1;
const X25519_AT = KEM_AT + KEM_CIPHERTEXT_LENGTH;

describe("sealing to an X25519 + ML-KEM-768 key", () => {
  test("opens with that key alone, names its version, and is fresh every time", async () => {
    const holder = identityOf(pairs());
    const key = hybridSealKey(holder);
    expect(key).toHaveLength(HYBRID_SEAL_KEY_LENGTH);
    const sealed = sealHybrid(key, message);
    expect([sealed[0], isHybridSealed(sealed)]).toEqual([2, true]);
    expect(await openHybrid(holder, sealed)).toEqual(message);
    expect(sealHybrid(key, message)).not.toEqual(sealed);
    await expect(openHybrid(identityOf(pairs()), sealed)).rejects.toThrow(DecryptError);
  });

  test("a changed ML-KEM half, X25519 half, body, version or length opens nothing", async () => {
    const holder = identityOf(pairs());
    const sealed = sealHybrid(hybridSealKey(holder), message);
    for (const at of [KEM_AT, X25519_AT - 1, X25519_AT, X25519_AT + 32, sealed.length - 1, 0])
      // oxlint-disable-next-line no-await-in-loop -- one changed byte after another
      await expect(openHybrid(holder, flip(sealed, at))).rejects.toThrow(DecryptError);
    await expect(openHybrid(holder, sealed.subarray(0, 40))).rejects.toThrow(DecryptError);
    await expect(openHybrid(holder, new Uint8Array(0))).rejects.toThrow(DecryptError);
  });

  test("one half's secret is not enough: both private keys must be the holder's", async () => {
    const own = pairs();
    const other = pairs();
    const sealed = sealHybrid(hybridSealKey(identityOf(own)), message);
    await expect(openHybrid(identityOf({ ...own, kem: other.kem }), sealed)).rejects.toThrow(DecryptError);
    await expect(openHybrid(identityOf({ ...own, classical: other.classical }), sealed)).rejects.toThrow(DecryptError);
  });

  test("the key is HKDF-SHA256 over both secrets, bound to both ciphertexts and both public keys", () => {
    const own = pairs();
    const sealed = sealHybrid(hybridSealKey(identityOf(own)), message);
    const kemCiphertext = sealed.subarray(KEM_AT, X25519_AT);
    const ephemeral = sealed.subarray(X25519_AT, X25519_AT + 32);
    const secrets = concatBytes(
      kemDecapsulate(kemCiphertext, own.kem.secretKey),
      x25519.getSharedSecret(own.classical.secretKey, ephemeral),
    );
    const label = new TextEncoder().encode("doriterm hybrid seal v2");
    const info = concatBytes(label, kemCiphertext, ephemeral, own.kem.publicKey, own.classical.publicKey);
    // RFC 5869 by hand: extract with a zero salt, then the first block of the expansion.
    const prk = createHmac("sha256", new Uint8Array(32)).update(secrets).digest();
    const key = new Uint8Array(createHmac("sha256", prk).update(info).update(Uint8Array.of(1)).digest());
    expect(chacha20poly1305(key, new Uint8Array(12)).decrypt(sealed.subarray(X25519_AT + 32))).toEqual(message);
  });

  test("a key of the wrong length, with a low-order X25519 half or an ML-KEM half out of range is no key", () => {
    const key = hybridSealKey(identityOf(pairs()));
    expect(isHybridSealKey(key)).toBe(true);
    expect(isHybridSealKey(key.subarray(1))).toBe(false);
    expect(isHybridSealKey(concatBytes(new Uint8Array(32), key.subarray(32)))).toBe(false);
    expect(isHybridSealKey(concatBytes(key.subarray(0, 32), new Uint8Array(1184).fill(0xff)))).toBe(false);
  });
});
