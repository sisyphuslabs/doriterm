import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  parseReleaseSecret as parseEd25519Secret,
  RELEASE_PUBLIC_KEYS as ED25519_PUBLIC_KEYS,
  releasePublicKey,
  signRelease as signEd25519,
  verifyRelease as verifyEd25519,
} from "./release.ts";

/**
 * How the release workflows sign: Ed25519, which every client checks, and ML-DSA-65 (FIPS 204) beside it (#3404). No
 * client reads the second signature yet, so nothing an app or the installer runs imports this module; the change that
 * makes them require it needs files that already carry it.
 */
export interface ReleasePublicKeys {
  readonly ed25519: readonly string[];
  readonly mldsa65: readonly string[];
}

/** The keys a release may be signed with, base64 of the raw public-key bytes (32 and 1952). */
export const RELEASE_PUBLIC_KEYS: ReleasePublicKeys = {
  ed25519: ED25519_PUBLIC_KEYS,
  mldsa65: [
    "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",
  ],
};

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

/** What each signature file's name adds to the name of the file it signs; the Ed25519 one is as it always was. */
export const RELEASE_SIGNATURE_SUFFIX = { ed25519: ".sig", mldsa65: ".mldsa65.sig" } as const;

const decode = (text: string, length: number): Uint8Array | undefined => {
  const trimmed = text.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return undefined;
  const bytes = Uint8Array.from(atob(trimmed), (char) => char.charCodeAt(0));
  return bytes.length === length ? bytes : undefined;
};
const encode = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** The public keys of one secret, as RELEASE_PUBLIC_KEYS writes them. */
export const releasePublicKeys = (secret: ReleaseSecret): ReleasePublicKeys => ({
  ed25519: [releasePublicKey(secret.ed25519)],
  mldsa65: [encode(ml_dsa65.keygen(secret.mldsa65).publicKey)],
});

/**
 * Both signatures over exactly `message`. Both are deterministic (ML-DSA by FIPS 204's deterministic variant), so every
 * run that signs the same bytes writes the same files.
 */
export const signRelease = (message: Uint8Array, secret: ReleaseSecret): ReleaseSignature => ({
  ed25519: signEd25519(message, secret.ed25519),
  mldsa65: `${encode(ml_dsa65.sign(message, ml_dsa65.keygen(secret.mldsa65).secretKey, { extraEntropy: false }))}\n`,
});

function verifyMldsa65(message: Uint8Array, signature: string, trusted: readonly string[]): boolean {
  const { signature: signatureBytes = 0, publicKey: publicKeyBytes = 0 } = ml_dsa65.lengths;
  const sig = decode(signature, signatureBytes);
  if (sig === undefined) return false;
  return trusted.some((key) => {
    const publicKey = decode(key, publicKeyBytes);
    return publicKey !== undefined && ml_dsa65.verify(sig, message, publicKey);
  });
}

/** Whether `message` carries both signatures, each by a trusted key; the workflows check what they sign and mirror. */
export const verifyRelease = (message: Uint8Array, signature: ReleaseSignature, trusted: ReleasePublicKeys): boolean =>
  verifyEd25519(message, signature.ed25519, trusted.ed25519) &&
  verifyMldsa65(message, signature.mldsa65, trusted.mldsa65);

/** The secret as the signing environment holds it: base64 of each algorithm's 32-byte seed. */
export function parseReleaseSecret(text: { readonly ed25519: string; readonly mldsa65: string }): ReleaseSecret {
  const mldsa65 = decode(text.mldsa65, 32);
  if (mldsa65 === undefined) throw new Error("the ML-DSA-65 release signing key is not base64 of 32 bytes");
  return { ed25519: parseEd25519Secret(text.ed25519), mldsa65 };
}
