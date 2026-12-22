import { expect, test } from "bun:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  parseReleaseSecret,
  RELEASE_PUBLIC_KEYS,
  type ReleaseSecret,
  releasePublicKeys,
  signRelease,
  verifyRelease,
} from "./release.ts";

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const secret = (): ReleaseSecret => ({
  ed25519: crypto.getRandomValues(new Uint8Array(32)),
  mldsa65: crypto.getRandomValues(new Uint8Array(32)),
});
const oldKey = secret();
const newKey = secret();
const sums = utf8("4ddfab64  doriface-host-linux-x64\n");

/** A signature file's text with one bit of the signature flipped: still well formed, no longer valid. */
const flipped = (signature: string): string => {
  const bytes = Uint8Array.fromBase64(signature.trim());
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  return `${bytes.toBase64()}\n`;
};

test("a release is signed by both algorithms over the same bytes, and verifies under its own keys alone", () => {
  const signature = signRelease(sums, oldKey);
  // Exactly the file a client from before ML-DSA reads: one Ed25519 signature and nothing else.
  expect(signature.ed25519).toBe(`${ed25519.sign(sums, oldKey.ed25519).toBase64()}\n`);
  expect(Uint8Array.fromBase64(signature.mldsa65.trim())).toHaveLength(3309);
  expect(verifyRelease(sums, signature, releasePublicKeys(oldKey))).toBe(true);
  expect(verifyRelease(sums, signature, releasePublicKeys(newKey))).toBe(false);
  expect(verifyRelease(sums, signature, { ed25519: [], mldsa65: [] })).toBe(false);
});

test("either signature failing refuses the release, however good the other is", () => {
  const signature = signRelease(sums, oldKey);
  const trusted = releasePublicKeys(oldKey);
  const other = signRelease(sums, newKey);
  expect(verifyRelease(sums, { ...signature, mldsa65: flipped(signature.mldsa65) }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, ed25519: flipped(signature.ed25519) }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, mldsa65: other.mldsa65 }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, ed25519: other.ed25519 }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, mldsa65: "" }, trusted)).toBe(false);
  expect(verifyRelease(sums, { ...signature, ed25519: "" }, trusted)).toBe(false);
  // A trust list that names no key for one algorithm trusts no release at all.
  expect(verifyRelease(sums, signature, { ...trusted, mldsa65: [] })).toBe(false);
  expect(verifyRelease(sums, signature, { ...trusted, ed25519: [] })).toBe(false);
});

test("a changed byte, a truncated or garbled signature, or a malformed key is refused", () => {
  const signature = signRelease(sums, oldKey);
  const trusted = releasePublicKeys(oldKey);
  const tampered = sums.slice();
  tampered[0] = (tampered[0] ?? 0) ^ 1;
  expect(verifyRelease(tampered, signature, trusted)).toBe(false);
  for (const half of ["ed25519", "mldsa65"] as const) {
    expect(verifyRelease(sums, { ...signature, [half]: signature[half].slice(0, 40) }, trusted)).toBe(false);
    expect(verifyRelease(sums, { ...signature, [half]: "not base64!" }, trusted)).toBe(false);
    const malformed = { ...trusted, [half]: ["AAAA", "", "x".repeat(44)] };
    expect(verifyRelease(sums, signature, malformed)).toBe(false);
  }
});

test("during a rotation a build that trusts both keys accepts either signature", () => {
  const [before, after] = [releasePublicKeys(oldKey), releasePublicKeys(newKey)];
  const both = {
    ed25519: [...before.ed25519, ...after.ed25519],
    mldsa65: [...before.mldsa65, ...after.mldsa65],
  };
  expect(verifyRelease(sums, signRelease(sums, oldKey), both)).toBe(true);
  expect(verifyRelease(sums, signRelease(sums, newKey), both)).toBe(true);
});

test("signing is deterministic, so the sign job and the mirror write the same bytes", () => {
  expect(signRelease(sums, oldKey)).toEqual(signRelease(sums, oldKey));
});

test("the shipped trust list is one key per algorithm, and no other key's signature passes it", () => {
  expect(RELEASE_PUBLIC_KEYS.ed25519).toHaveLength(1);
  expect(RELEASE_PUBLIC_KEYS.mldsa65).toHaveLength(1);
  const classical = Uint8Array.fromBase64(RELEASE_PUBLIC_KEYS.ed25519[0] ?? "");
  expect(classical).toHaveLength(32);
  expect(ed25519.Point.fromBytes(classical).isSmallOrder()).toBe(false);
  expect(Uint8Array.fromBase64(RELEASE_PUBLIC_KEYS.mldsa65[0] ?? "")).toHaveLength(1952);
  // A key of the same shape signs, and the shipped list (the default) refuses what that key's own list accepts.
  const signature = signRelease(sums, oldKey);
  expect(verifyRelease(sums, signature, releasePublicKeys(oldKey))).toBe(true);
  expect(verifyRelease(sums, signature)).toBe(false);
});

test("the signing secret is base64 of a 32-byte seed for each algorithm", () => {
  const text = { ed25519: `${oldKey.ed25519.toBase64()}\n`, mldsa65: oldKey.mldsa65.toBase64() };
  expect(parseReleaseSecret(text)).toEqual(oldKey);
  expect(() => parseReleaseSecret({ ...text, ed25519: "c2hvcnQ=" })).toThrow("Ed25519 release signing key");
  expect(() => parseReleaseSecret({ ...text, mldsa65: "c2hvcnQ=" })).toThrow("ML-DSA-65 release signing key");
});
