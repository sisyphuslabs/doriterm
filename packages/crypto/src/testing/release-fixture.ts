import { RELEASE_SIGNATURE_SUFFIX, type ReleaseSecret, type ReleaseSignature, signRelease } from "../release.ts";

/** A signing secret no shipped build trusts: a fresh one, or the same one every time for a given `fill`. */
export const releaseSecret = (fill?: number): ReleaseSecret => {
  const seed = (): Uint8Array =>
    fill === undefined ? crypto.getRandomValues(new Uint8Array(32)) : new Uint8Array(32).fill(fill);
  return { ed25519: seed(), mldsa65: seed() };
};

/** The signature files beside `file`, by name, as a release publishes them. */
export const signatureFiles = (file: string, signature: ReleaseSignature): Record<string, string> => ({
  [`${file}${RELEASE_SIGNATURE_SUFFIX.ed25519}`]: signature.ed25519,
  [`${file}${RELEASE_SIGNATURE_SUFFIX.mldsa65}`]: signature.mldsa65,
});

/** `file`'s signature files over `body`, signed by `secret`. */
export const signedFiles = (file: string, body: string, secret: ReleaseSecret): Record<string, string> =>
  signatureFiles(file, signRelease(new TextEncoder().encode(body), secret));

/** The same signature with its ML-DSA half made by a key nobody trusts: Ed25519 alone still verifies. */
export const withForeignMldsa = (body: string, signature: ReleaseSignature): ReleaseSignature => ({
  ...signature,
  mldsa65: signRelease(new TextEncoder().encode(body), releaseSecret()).mldsa65,
});
