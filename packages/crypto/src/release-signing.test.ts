import { expect, test } from "bun:test";
import { verifyRelease as verifyAsClientsDo } from "./release.ts";
import {
  parseReleaseSecret,
  RELEASE_PUBLIC_KEYS,
  releasePublicKeys,
  signRelease,
  verifyRelease,
} from "./release-signing.ts";
import { releaseSecret, withForeignMldsa } from "./testing/release-fixture.ts";

const text = "4ddfab64  doriface-host-linux-x64\n";
const sums = new TextEncoder().encode(text);
const secret = releaseSecret();
const trusted = releasePublicKeys(secret);

test("clients of today read the Ed25519 file exactly as before, and the ML-DSA-65 one stands beside it", () => {
  const signature = signRelease(sums, secret);
  expect(signature.ed25519).toMatch(/^[A-Za-z0-9+/]{86}==\n$/);
  expect(verifyAsClientsDo(sums, signature.ed25519, trusted.ed25519)).toBe(true);
  expect(Uint8Array.fromBase64(signature.mldsa65.trim())).toHaveLength(3309);
  expect(signRelease(sums, secret)).toEqual(signature);
});

test("a publisher accepts only both signatures, each by a trusted key over these bytes", () => {
  const signature = signRelease(sums, secret);
  const other = releaseSecret();
  expect(verifyRelease(sums, signature, trusted)).toBe(true);
  expect(verifyRelease(sums, withForeignMldsa(text, signature), trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, ed25519: signRelease(sums, other).ed25519 }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, mldsa65: "" }, trusted)).toBe(false);
  expect(verifyRelease(new TextEncoder().encode("other"), signature, trusted)).toBe(false);
  expect(verifyRelease(sums, signature, releasePublicKeys(other))).toBe(false);
});

test("the ML-DSA-65 key is one 1952-byte key, and the secret is base64 of a 32-byte seed for each algorithm", () => {
  expect(RELEASE_PUBLIC_KEYS.mldsa65.map((key) => Uint8Array.fromBase64(key).length)).toEqual([1952]);
  const encoded = { ed25519: secret.ed25519.toBase64(), mldsa65: `${secret.mldsa65.toBase64()}\n` };
  expect(parseReleaseSecret(encoded)).toEqual(secret);
  expect(() => parseReleaseSecret({ ...encoded, mldsa65: "c2hvcnQ=" })).toThrow("ML-DSA-65 release signing key");
});
