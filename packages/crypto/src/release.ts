import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

import { RELEASE_PUBLIC_KEYS } from "./release-keys.ts";

export { RELEASE_PUBLIC_KEYS };

/** The public keys a build trusts, per algorithm, each base64 of the raw key bytes. */
export type ReleasePublicKeys = typeof RELEASE_PUBLIC_KEYS;

/** The 32-byte seed of each signing key. */
export interface ReleaseSecret {
  readonly ed25519: Uint8Array;
  readonly mldsa65: Uint8Array;
}

/** The two detached signature files over one message, each base64 of the raw signature and a newline. */
export interface ReleaseSignature {
  readonly ed25519: string;
  readonly mldsa65: string;
}

/**
 * What each signature file's name adds to the name of the file it signs. The Ed25519 one is what every client from
 * before #3404 reads, byte for byte as it was, so those clients never see the second file.
 */
export const RELEASE_SIGNATURE_SUFFIX = { ed25519: ".sig", mldsa65: ".mldsa65.sig" } as const;

const SEED_BYTES = 32;

// atob/btoa rather than Uint8Array.fromBase64/toBase64: this also runs under Node 24 (Playwright specs sign fixture
// manifests), which has neither. Keys and signatures are at most 3309 bytes, so the string round trip costs nothing.
const decode = (text: string, length: number): Uint8Array | null => {
  const trimmed = text.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  const bytes = Uint8Array.from(atob(trimmed), (char) => char.charCodeAt(0));
  return bytes.length === length ? bytes : null;
};

const encode = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** The public keys of one secret, as RELEASE_PUBLIC_KEYS writes them. */
export const releasePublicKeys = (secret: ReleaseSecret): ReleasePublicKeys => ({
  ed25519: [encode(ed25519.getPublicKey(secret.ed25519))],
  mldsa65: [encode(ml_dsa65.keygen(secret.mldsa65).publicKey)],
});

/**
 * Both signatures over exactly `message`. Both are deterministic (ML-DSA by FIPS 204's deterministic variant), so every
 * run that signs the same bytes writes the same files.
 */
export const signRelease = (message: Uint8Array, secret: ReleaseSecret): ReleaseSignature => ({
  ed25519: `${encode(ed25519.sign(message, secret.ed25519))}\n`,
  mldsa65: `${encode(ml_dsa65.sign(message, ml_dsa65.keygen(secret.mldsa65).secretKey, { extraEntropy: false }))}\n`,
});

/** Whether `signature` is one of `trusted`'s over exactly `message`; anything malformed is false. */
function signedByOne(
  algorithm: typeof ed25519 | typeof ml_dsa65,
  message: Uint8Array,
  signature: string,
  trusted: readonly string[],
): boolean {
  const { signature: signatureBytes, publicKey: publicKeyBytes } = algorithm.lengths;
  if (signatureBytes === undefined || publicKeyBytes === undefined) return false;
  const sig = decode(signature, signatureBytes);
  if (sig === null) return false;
  return trusted.some((key) => {
    const publicKey = decode(key, publicKeyBytes);
    if (publicKey === null) return false;
    try {
      return algorithm.verify(sig, message, publicKey);
    } catch (error) {
      if (error instanceof Error) return false;
      throw error;
    }
  });
}

/**
 * Whether `message` carries both signatures, each by a trusted key of its algorithm. One failing refuses the release:
 * a forger must break Ed25519 and ML-DSA-65, not either.
 */
export const verifyRelease = (
  message: Uint8Array,
  signature: ReleaseSignature,
  trusted: ReleasePublicKeys = RELEASE_PUBLIC_KEYS,
): boolean =>
  signedByOne(ed25519, message, signature.ed25519, trusted.ed25519) &&
  signedByOne(ml_dsa65, message, signature.mldsa65, trusted.mldsa65);

function seedOf(text: string, algorithm: string): Uint8Array {
  const seed = decode(text, SEED_BYTES);
  if (seed === null) throw new Error(`the ${algorithm} release signing key is not base64 of ${SEED_BYTES} bytes`);
  return seed;
}

/** The secret as the signing environment holds it: base64 of each algorithm's 32-byte seed. */
export const parseReleaseSecret = (text: { readonly ed25519: string; readonly mldsa65: string }): ReleaseSecret => ({
  ed25519: seedOf(text.ed25519, "Ed25519"),
  mldsa65: seedOf(text.mldsa65, "ML-DSA-65"),
});
