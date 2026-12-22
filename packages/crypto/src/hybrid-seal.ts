import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8 } from "./encoding.ts";
import { generateX25519 } from "./identity.ts";
import { DecryptError, TAG_LENGTH } from "./noise/cipher-state.ts";
import {
  KEM_CIPHERTEXT_LENGTH,
  KEM_PUBLIC_LENGTH,
  kemDecapsulate,
  kemEncapsulate,
  type KemKeyPair,
} from "./noise/kem.ts";
import type { StaticKey } from "./static-key.ts";

/**
 * Seals a small secret to an X25519 + ML-KEM-768 key (#3404), so opening it takes breaking both:
 *
 *   version (1) || ML-KEM ciphertext (1088) || ephemeral X25519 key (32) || ChaCha20-Poly1305 ciphertext
 *
 * The combiner follows X-Wing: one KDF over both shared secrets and over both ciphertexts and public keys, here
 * HKDF-SHA256 (ikm: ML-KEM secret || X25519 secret; info: label || everything public). The key seals one message, so its
 * nonce is zero. Version 1 is the age format this replaces, whose files start with the letter "a".
 */
const VERSION = 2;
const LABEL = utf8("doriterm hybrid seal v2");
const X25519_LENGTH = 32;
const NONCE = new Uint8Array(12);
const NO_SALT = new Uint8Array(0);
const KEM_AT = 1;
const X25519_AT = KEM_AT + KEM_CIPHERTEXT_LENGTH;
const BODY_AT = X25519_AT + X25519_LENGTH;

/** A sealing key: the X25519 public key, then the ML-KEM-768 one. */
export const HYBRID_SEAL_KEY_LENGTH = X25519_LENGTH + KEM_PUBLIC_LENGTH;

export interface HybridSealIdentity {
  readonly x25519: StaticKey;
  readonly kem: KemKeyPair;
}

export const hybridSealKey = (identity: HybridSealIdentity): Uint8Array =>
  concatBytes(identity.x25519.publicKey, identity.kem.publicKey);

export const isHybridSealed = (sealed: Uint8Array): boolean => sealed[0] === VERSION;

interface Exchange {
  readonly kemSecret: Uint8Array;
  readonly x25519Secret: Uint8Array;
  readonly kemCiphertext: Uint8Array;
  readonly ephemeral: Uint8Array;
  readonly kemPublic: Uint8Array;
  readonly x25519Public: Uint8Array;
}

function cipherOf(exchange: Exchange): ReturnType<typeof chacha20poly1305> {
  const secrets = concatBytes(exchange.kemSecret, exchange.x25519Secret);
  const info = concatBytes(
    LABEL,
    exchange.kemCiphertext,
    exchange.ephemeral,
    exchange.kemPublic,
    exchange.x25519Public,
  );
  return chacha20poly1305(hkdf(sha256, secrets, NO_SALT, info, 32), NONCE);
}

/** Throws for a key {@link isHybridSealKey} refuses. */
export function sealHybrid(key: Uint8Array, plaintext: Uint8Array): Uint8Array {
  if (key.byteLength !== HYBRID_SEAL_KEY_LENGTH) throw new RangeError("a hybrid sealing key is 1216 bytes");
  const x25519Public = key.subarray(0, X25519_LENGTH);
  const kemPublic = key.subarray(X25519_LENGTH);
  const ephemeral = generateX25519();
  const { ciphertext: kemCiphertext, sharedSecret: kemSecret } = kemEncapsulate(kemPublic);
  const cipher = cipherOf({
    kemSecret,
    x25519Secret: x25519.getSharedSecret(ephemeral.secretKey, x25519Public),
    kemCiphertext,
    ephemeral: ephemeral.publicKey,
    kemPublic,
    x25519Public,
  });
  return concatBytes(Uint8Array.of(VERSION), kemCiphertext, ephemeral.publicKey, cipher.encrypt(plaintext));
}

/** Whether something can be sealed to `key`: its length, its X25519 point and FIPS 203's check of its ML-KEM half. */
export function isHybridSealKey(key: Uint8Array): boolean {
  try {
    sealHybrid(key, new Uint8Array(0));
    return true;
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
}

/** The sealed secret, or a {@link DecryptError} for anything not sealed to exactly this identity. */
export async function openHybrid(identity: HybridSealIdentity, sealed: Uint8Array): Promise<Uint8Array> {
  if (!isHybridSealed(sealed) || sealed.byteLength < BODY_AT + TAG_LENGTH)
    throw new DecryptError("not a hybrid sealed secret");
  const kemCiphertext = sealed.subarray(KEM_AT, X25519_AT);
  const ephemeral = sealed.subarray(X25519_AT, BODY_AT);
  try {
    const cipher = cipherOf({
      kemSecret: kemDecapsulate(kemCiphertext, identity.kem.secretKey),
      x25519Secret: await identity.x25519.dh(ephemeral),
      kemCiphertext,
      ephemeral,
      kemPublic: identity.kem.publicKey,
      x25519Public: identity.x25519.publicKey,
    });
    return cipher.decrypt(sealed.subarray(BODY_AT));
  } catch (cause) {
    throw new DecryptError("the hybrid sealed secret does not open with this key", { cause });
  }
}
