import { describe, expect, test } from "bun:test";
import { blake2s } from "@noble/hashes/blake2.js";
import { concatBytes } from "../encoding.ts";
import { at, hexAt, list, loadVectorFile } from "../testing/vector-file.ts";
import { KEM_CIPHERTEXT_LENGTH, KEM_ID_LENGTH, kemDecapsulate, kemEncapsulate, kemIdOf, kemKeygen } from "./kem.ts";

const vectors = await loadVectorFile("mlkem768-acvp.json");
const cases = (group: string): readonly unknown[] => list(vectors, group);
const tcIdOf = (testCase: unknown): string => String(at(testCase, "tcId"));

describe("ML-KEM-768 through the pinned library, NIST ACVP vectors", () => {
  test.each(cases("keyGen").map((testCase) => [tcIdOf(testCase), testCase]))("keyGen, tcId %s", (_id, testCase) => {
    const pair = kemKeygen(concatBytes(hexAt(testCase, "d"), hexAt(testCase, "z")));
    expect(pair.publicKey).toEqual(hexAt(testCase, "ek"));
    expect(pair.secretKey).toEqual(hexAt(testCase, "dk"));
  });

  test.each(cases("encapsulation").map((testCase) => [tcIdOf(testCase), testCase]))(
    "encapsulation, tcId %s",
    (_id, testCase) => {
      const sealed = kemEncapsulate(hexAt(testCase, "ek"), hexAt(testCase, "m"));
      expect(sealed.ciphertext).toEqual(hexAt(testCase, "c"));
      expect(sealed.sharedSecret).toEqual(hexAt(testCase, "k"));
    },
  );

  test.each(cases("decapsulation").map((testCase) => [tcIdOf(testCase), testCase]))(
    "decapsulation, tcId %s",
    (_id, testCase) => {
      expect(kemDecapsulate(hexAt(testCase, "c"), hexAt(testCase, "dk"))).toEqual(hexAt(testCase, "k"));
    },
  );

  test.each(cases("encapsulationKeyCheck").map((testCase) => [tcIdOf(testCase), testCase]))(
    "encapsulation key check, tcId %s",
    (_id, testCase) => {
      const encapsulate = (): unknown => kemEncapsulate(hexAt(testCase, "ek"));
      const passed = at(testCase, "testPassed");
      if (typeof passed !== "boolean") throw new Error("vector testPassed is not a boolean");
      if (passed) expect(encapsulate).not.toThrow();
      else expect(encapsulate).toThrow();
    },
  );
});

describe("ML-KEM-768 inputs the wire can carry", () => {
  test("a ciphertext of the wrong length is refused, not decapsulated", () => {
    const pair = kemKeygen();
    const { ciphertext } = kemEncapsulate(pair.publicKey);
    expect(ciphertext.byteLength).toBe(KEM_CIPHERTEXT_LENGTH);
    expect(() => kemDecapsulate(ciphertext.subarray(1), pair.secretKey)).toThrow();
    expect(() => kemDecapsulate(concatBytes(ciphertext, Uint8Array.of(0)), pair.secretKey)).toThrow();
  });

  test("a key's id is the first 16 bytes of BLAKE2s of its public key", () => {
    const { publicKey } = kemKeygen(new Uint8Array(64).fill(9));
    expect(kemIdOf(publicKey)).toEqual(blake2s(publicKey).subarray(0, KEM_ID_LENGTH));
  });
});
