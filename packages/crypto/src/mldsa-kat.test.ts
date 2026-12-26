import { describe, expect, test } from "bun:test";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { concatBytes } from "./encoding.ts";
import { at, hexAt, list, loadVectorFile } from "./testing/vector-file.ts";

const vectors = await loadVectorFile("mldsa65-acvp.json");
const cases = (group: string): readonly unknown[] => list(vectors, group);
const tcIdOf = (testCase: unknown): string => String(at(testCase, "tcId"));
const hexBytes = (testCase: unknown, field: string): Uint8Array<ArrayBuffer> => new Uint8Array(hexAt(testCase, field));

const MLDSA65_PUBLIC_LENGTH = 1952;
const MLDSA65_SECRET_LENGTH = 4032;
const MLDSA65_SIGNATURE_LENGTH = 3309;

describe("ML-DSA-65 (FIPS 204) through the pinned library, NIST ACVP vectors", () => {
  test.each(cases("keyGen").map((testCase) => [tcIdOf(testCase), testCase]))("keyGen, tcId %s", (_id, testCase) => {
    const pair = ml_dsa65.keygen(hexBytes(testCase, "seed"));
    expect(pair.publicKey.byteLength).toBe(MLDSA65_PUBLIC_LENGTH);
    expect(pair.secretKey.byteLength).toBe(MLDSA65_SECRET_LENGTH);
    expect(pair.publicKey).toEqual(hexBytes(testCase, "pk"));
    expect(pair.secretKey).toEqual(hexBytes(testCase, "sk"));
  });

  test.each(cases("sigGenDeterministic").map((testCase) => [tcIdOf(testCase), testCase]))(
    "sigGen deterministic pure, tcId %s",
    (_id, testCase) => {
      const sig = ml_dsa65.sign(hexBytes(testCase, "message"), hexBytes(testCase, "sk"), {
        context: hexBytes(testCase, "context"),
        extraEntropy: false,
      });
      expect(sig.byteLength).toBe(MLDSA65_SIGNATURE_LENGTH);
      expect(sig).toEqual(hexBytes(testCase, "signature"));
    },
  );

  test.each(cases("sigGenHedged").map((testCase) => [tcIdOf(testCase), testCase]))(
    "sigGen hedged pure, tcId %s",
    (_id, testCase) => {
      const sig = ml_dsa65.sign(hexBytes(testCase, "message"), hexBytes(testCase, "sk"), {
        context: hexBytes(testCase, "context"),
        extraEntropy: hexBytes(testCase, "rnd"),
      });
      expect(sig.byteLength).toBe(MLDSA65_SIGNATURE_LENGTH);
      expect(sig).toEqual(hexBytes(testCase, "signature"));
    },
  );

  test.each(cases("sigVer").map((testCase) => [tcIdOf(testCase), String(at(testCase, "reason")), testCase]))(
    "sigVer pure, tcId %s (%s)",
    (_id, _reason, testCase) => {
      const expected = at(testCase, "testPassed");
      if (typeof expected !== "boolean") throw new Error("vector testPassed is not a boolean");
      const ok = ml_dsa65.verify(
        hexBytes(testCase, "signature"),
        hexBytes(testCase, "message"),
        hexBytes(testCase, "pk"),
        { context: hexBytes(testCase, "context") },
      );
      expect(ok).toBe(expected);
    },
  );
});

describe("ML-DSA-65 wire-boundary validation", () => {
  test("truncated or trailing-byte signatures are refused with RangeError", () => {
    const valid = cases("sigVer").find((testCase) => at(testCase, "testPassed") === true);
    if (valid === undefined) throw new Error("missing valid ML-DSA-65 sigVer vector");
    const sig = hexBytes(valid, "signature");
    const msg = hexBytes(valid, "message");
    const pk = hexBytes(valid, "pk");
    const opts = { context: hexBytes(valid, "context") };
    expect(() => ml_dsa65.verify(sig.subarray(1), msg, pk, opts)).toThrow(RangeError);
    expect(() => ml_dsa65.verify(new Uint8Array(concatBytes(sig, Uint8Array.of(0))), msg, pk, opts)).toThrow(
      RangeError,
    );
  });
});
