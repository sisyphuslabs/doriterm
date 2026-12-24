import { type ReleaseSecret, type ReleaseSignature, signRelease } from "../release-signing.ts";

/** A fresh signing secret no shipped build trusts. */
export const releaseSecret = (): ReleaseSecret => ({
  ed25519: crypto.getRandomValues(new Uint8Array(32)),
  mldsa65: crypto.getRandomValues(new Uint8Array(32)),
});

/** The same signature with its ML-DSA half made by a key nobody trusts: Ed25519 alone still verifies. */
export const withForeignMldsa = (body: string, signature: ReleaseSignature): ReleaseSignature => ({
  ...signature,
  mldsa65: signRelease(new TextEncoder().encode(body), releaseSecret()).mldsa65,
});
