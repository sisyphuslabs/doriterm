import { describe, expect, test } from "bun:test";
import { signatureCheck, signerFromSeed } from "../endpoint/tokens/signing-key.ts";
import {
  canonicalBody,
  parseCapabilityToken,
  serializeCapabilityToken,
} from "../src/bunshin/capability-token.ts";
import { NATIVE_PUBLIC_KEY, NATIVE_SEED, NATIVE_VECTORS } from "./support/token-vectors.ts";

const parsed = (serialized: string) => {
  const result = parseCapabilityToken(serialized);
  if (!result.ok) throw new Error(`expected a token: ${result.reason}`);
  return result.token;
};

const reasonOf = (serialized: string): string | undefined => {
  const result = parseCapabilityToken(serialized);
  return result.ok ? undefined : result.reason;
};

const native = JSON.parse(NATIVE_VECTORS[0].token);
const nativeWith = (patch: Record<string, unknown>): string =>
  JSON.stringify({ ...native, ...patch });
const nativeWithout = (field: string): string =>
  JSON.stringify(Object.fromEntries(Object.entries(native).filter(([key]) => key !== field)));

describe("bunshin's own tokens", () => {
  test("the key from bunshin's seed has bunshin's public key", async () => {
    expect((await signerFromSeed(NATIVE_SEED)).publicKey).toBe(NATIVE_PUBLIC_KEY);
  });

  for (const [at, vector] of NATIVE_VECTORS.entries()) {
    test(`vector ${at}: parsed, its canonical body is bunshin's, and it serializes back byte for byte`, () => {
      const token = parsed(vector.token);
      expect(token.expiry).toBe(vector.expiry);
      expect(canonicalBody(token)).toBe(vector.canonical);
      expect(serializeCapabilityToken(token)).toBe(vector.token);
    });

    test(`vector ${at}: bunshin's signature verifies, and signing its body again gives the same one`, async () => {
      const token = parsed(vector.token);
      expect(await signatureCheck(NATIVE_PUBLIC_KEY)(vector.canonical, token.sig)).toBe(true);
      expect(await (await signerFromSeed(NATIVE_SEED)).sign(canonicalBody(token))).toBe(token.sig);
    });
  }
});

describe("a malformed token string", () => {
  test("not JSON, or not an object", () => {
    expect(reasonOf("{")).toBe("token must be a JSON object");
    expect(reasonOf("[]")).toBe("token must be a JSON object");
    expect(reasonOf('"x"')).toBe("token must be a JSON object");
  });

  test("a field the schema lacks", () => {
    expect(reasonOf(nativeWith({ extra: 1 }))).toBe("unknown field `extra` in the token");
  });

  test("a version other than 1", () => {
    expect(reasonOf(nativeWith({ ver: 2 }))).toBe("`ver` must be 1");
  });

  test("a missing or empty required string", () => {
    for (const field of ["issuer", "accountId", "machineId", "pathJail", "nonce", "sig"]) {
      expect(reasonOf(nativeWithout(field))).toBe(`\`${field}\` must be a non-empty string`);
      expect(reasonOf(nativeWith({ [field]: "" }))).toBe(`\`${field}\` must be a non-empty string`);
    }
    expect(reasonOf(nativeWith({ taskId: "" }))).toBe("`taskId` must be a non-empty string");
  });

  test("a time that is not a non-negative safe integer", () => {
    for (const value of [-1, 1.5, "1", 2 ** 53]) {
      expect(reasonOf(nativeWith({ expiry: value }))).toBe(
        "`expiry` must be a non-negative safe integer",
      );
    }
    expect(reasonOf(nativeWithout("notBefore"))).toBe(
      "`notBefore` must be a non-negative safe integer",
    );
  });

  test("allowedOps that is not an array of non-empty strings", () => {
    expect(reasonOf(nativeWith({ allowedOps: "fs.read" }))).toBe("`allowedOps` must be an array");
    expect(reasonOf(nativeWith({ allowedOps: [""] }))).toBe(
      "`allowedOps` must hold non-empty strings",
    );
  });

  test("a constraint outside the five kinds or with a field its kind lacks", () => {
    const bad = [
      { kind: "glob" },
      { kind: "any", value: 1 },
      { kind: "exact" },
      { kind: "prefix", prefix: "" },
      { kind: "oneOf", values: [] },
      { kind: "range", min: 1 },
      { kind: "range", min: "1", max: 2 },
      "any",
    ];
    for (const constraint of bad) {
      expect(reasonOf(nativeWith({ argConstraints: { cmd: constraint } }))).toBe(
        'argConstraints["cmd"] is not a valid constraint',
      );
    }
    expect(reasonOf(nativeWithout("argConstraints"))).toBe("`argConstraints` must be an object");
  });
});
