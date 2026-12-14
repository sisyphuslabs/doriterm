import { describe, expect, test } from "bun:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { concatBytes, utf8 } from "./encoding.ts";
import { ed25519FromSecret, hostIdOf } from "./identity.ts";
import { kemIdOf, kemKeygen } from "./noise/kem.ts";
import {
  encodeSuiteRecord,
  readSuiteRecord,
  SUITE_RECORD_LENGTH,
  SUITE_RECORD_MAX,
  type SuiteRecordInput,
  usableForSessionPq,
} from "./suite-record.ts";

const DAY = 86_400_000;
const signer = ed25519FromSecret(new Uint8Array(32).fill(10));
const hostId = hostIdOf(signer.publicKey);
const kem = kemKeygen(new Uint8Array(64).fill(9));
const input: SuiteRecordInput = {
  hostId,
  seq: 7,
  issuedAt: 1_800_000_000_000,
  expiresAt: 1_800_000_000_000 + 30 * DAY,
  suites: { x25519: true, hybrid: true },
  requireHybrid: false,
  kemKey: kem.publicKey,
};
const SIGNED_LABEL = utf8("doriterm suite record v1");
const BODY = SUITE_RECORD_LENGTH - 64;

/** Rewrites body bytes and signs the result with `secret`, as a host holding that key would. */
function resigned(record: Uint8Array, rewrite: (body: Uint8Array) => void, secret = signer.secretKey): Uint8Array {
  const body = record.slice(0, BODY);
  rewrite(body);
  return concatBytes(body, ed25519.sign(concatBytes(SIGNED_LABEL, body), secret));
}

const at = {
  hostId: 1,
  signPub: 27,
  seq: 59,
  issuedAt: 67,
  expiresAt: 75,
  suites: 83,
  require: 84,
  kemId: 85,
} as const;
const setU64 = (body: Uint8Array, offset: number, value: number): void =>
  new DataView(body.buffer, body.byteOffset).setBigUint64(offset, BigInt(value), true);

describe("a suite record", () => {
  test("is the contract's fixed 1349 bytes, under SUITE_RECORD_MAX, and reads back what was signed", () => {
    const record = encodeSuiteRecord(input, signer.secretKey);
    expect(record.byteLength).toBe(SUITE_RECORD_LENGTH);
    expect(SUITE_RECORD_LENGTH).toBe(1349);
    expect(SUITE_RECORD_LENGTH).toBeLessThanOrEqual(SUITE_RECORD_MAX);
    const read = readSuiteRecord(record, { hostId });
    if (!read.ok) throw new Error(`refused: ${read.reason}`);
    expect(read.record).toEqual({ ...input, signPub: signer.publicKey, kemId: kemIdOf(kem.publicKey) });
  });

  test("verifies with nothing but the hostId a paired device already stores", () => {
    const record = encodeSuiteRecord(input, signer.secretKey);
    expect(readSuiteRecord(record, { hostId }).ok).toBe(true);
  });

  test("is usable for a session-pq dial only before it expires", () => {
    const read = readSuiteRecord(encodeSuiteRecord(input, signer.secretKey), { hostId });
    if (!read.ok) throw new Error(read.reason);
    expect(usableForSessionPq(read.record, input.expiresAt - 1)).toBe(true);
    expect(usableForSessionPq(read.record, input.expiresAt)).toBe(false);
  });
});

const reasonOf = (bytes: Uint8Array, minSeq?: number): string => {
  const read = readSuiteRecord(bytes, { hostId, minSeq });
  return read.ok ? "accepted" : read.reason;
};

const hybridOff = (body: Uint8Array): void => {
  body[at.suites] = 0b01;
  body[at.require] = 1;
};

describe("a suite record is refused", () => {
  const record = encodeSuiteRecord(input, signer.secretKey);

  test("at any other length or version", () => {
    expect(reasonOf(record.subarray(1))).toBe("length");
    expect(reasonOf(concatBytes(record, Uint8Array.of(0)))).toBe("length");
    expect(reasonOf(resigned(record, (body) => void (body[0] = 2)))).toBe("version");
  });

  test("when its signing key is another host's, even when that host signed it, or when it names another host", () => {
    const other = ed25519FromSecret(new Uint8Array(32).fill(11));
    const theirs = encodeSuiteRecord({ ...input, hostId: hostIdOf(other.publicKey) }, other.secretKey);
    expect(reasonOf(theirs)).toBe("host");
    const swapped = resigned(theirs, (body) => body.set(utf8(hostId), at.hostId), other.secretKey);
    expect(reasonOf(swapped)).toBe("host");
    const named = resigned(record, (body) => body.set(utf8("a".repeat(26)), at.hostId));
    expect(reasonOf(named)).toBe("host");
  });

  test("when any signed byte or the signature changes", () => {
    for (const offset of [at.seq, at.suites, at.kemId, BODY - 1, BODY, SUITE_RECORD_LENGTH - 1]) {
      const copy = record.slice();
      copy[offset] = (copy[offset] ?? 0) ^ 1;
      expect(reasonOf(copy)).toBe("signature");
    }
  });

  test("when its kemId is not the id of its key", () => {
    expect(reasonOf(resigned(record, (body) => void (body[at.kemId] = (body[at.kemId] ?? 0) ^ 1)))).toBe("kem-id");
  });

  test("when its fields break the contract", () => {
    const longLived = resigned(record, (body) => setU64(body, at.expiresAt, input.issuedAt + 35 * DAY + 1));
    expect(reasonOf(longLived)).toBe("fields");
    expect(reasonOf(resigned(record, (body) => setU64(body, at.expiresAt, input.issuedAt)))).toBe("fields");
    expect(reasonOf(resigned(record, (body) => setU64(body, at.seq, Number.MAX_SAFE_INTEGER + 1)))).toBe("fields");
    expect(reasonOf(resigned(record, (body) => void (body[at.suites] = 0b111)))).toBe("fields");
    expect(reasonOf(resigned(record, (body) => void (body[at.suites] = 0)))).toBe("fields");
    expect(reasonOf(resigned(record, (body) => void (body[at.require] = 2)))).toBe("fields");
    expect(reasonOf(resigned(record, hybridOff))).toBe("fields");
    expect(reasonOf(resigned(record, (body) => setU64(body, at.expiresAt, input.issuedAt + 35 * DAY)))).toBe(
      "accepted",
    );
  });

  test("when its seq is below the last one accepted", () => {
    expect(reasonOf(record, input.seq + 1)).toBe("stale");
    expect(reasonOf(record, input.seq)).toBe("accepted");
  });
});
