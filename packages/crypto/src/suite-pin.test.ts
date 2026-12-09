import { describe, expect, test } from "bun:test";
import { ed25519FromSecret, hostIdOf } from "./identity.ts";
import { CloseCode, SecureLinkError } from "./link.ts";
import { kemKeygen } from "./noise/kem.ts";
import { encodeSuiteRecord, type SuiteRecordInput } from "./suite-record.ts";
import { dialWithSuite, earlyAllowed, PqHandshakeRefusedError, pinAfter, suiteFor } from "./suite-pin.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const signer = ed25519FromSecret(fill(10));
const hostId = hostIdOf(signer.publicKey);
const kem = kemKeygen(fill(9, 64));
const base: SuiteRecordInput = {
  hostId,
  seq: 5,
  issuedAt: T0,
  expiresAt: T0 + 30 * DAY,
  suites: { x25519: true, hybrid: true },
  requireHybrid: false,
  kemKey: kem.publicKey,
};
const record = (changes: Partial<SuiteRecordInput> = {}): Uint8Array =>
  encodeSuiteRecord({ ...base, ...changes }, signer.secretKey);
const stranger = ed25519FromSecret(fill(11));

describe("choosing what to offer a host", () => {
  test("no pin: the X25519 kind with the opt-in", () => {
    expect(suiteFor(undefined, hostId, T0)).toEqual({ kind: "opt-in" });
  });

  test("a pin whose record is still valid: session-pq with its key; expired, or its key refused: session-pq-eph", () => {
    expect(suiteFor(record(), hostId, T0)).toEqual({ kind: "hybrid", kemKey: kem.publicKey });
    expect(suiteFor(record(), hostId, base.expiresAt)).toEqual({ kind: "hybrid" });
    expect(suiteFor(record(), hostId, T0, { staleKey: true })).toEqual({ kind: "hybrid" });
  });

  test("a pin that no longer verifies is still a pin: hybrid, never X25519", () => {
    const broken = record().slice();
    broken[broken.length - 1] = (broken[broken.length - 1] ?? 0) ^ 1;
    expect(suiteFor(broken, hostId, T0)).toEqual({ kind: "hybrid" });
    expect(suiteFor(new Uint8Array(3), hostId, T0)).toEqual({ kind: "hybrid" });
  });

  test("early bytes go out on every kind but session-pq-eph", () => {
    expect([{ kind: "opt-in" } as const, { kind: "hybrid", kemKey: kem.publicKey } as const].map(earlyAllowed)).toEqual([
      true,
      true,
    ]);
    expect(earlyAllowed({ kind: "hybrid" })).toBe(false);
  });
});

describe("what a received record does to the pin", () => {
  test("no record, or one that does not verify for this host: the pin stays as it was", () => {
    expect(pinAfter(record(), undefined, hostId)).toEqual({ record: record(), changed: false });
    const theirs = encodeSuiteRecord({ ...base, hostId: hostIdOf(stranger.publicKey) }, stranger.secretKey);
    expect(pinAfter(undefined, theirs, hostId)).toEqual({ record: undefined, changed: false });
    expect(pinAfter(record(), theirs, hostId)).toEqual({ record: record(), changed: false });
  });

  test("a valid record that lists hybrid pins the host; a newer one replaces the pin, an older one is refused", () => {
    expect(pinAfter(undefined, record(), hostId)).toEqual({ record: record(), changed: true });
    const newer = record({ seq: 6, kemKey: kemKeygen(fill(8, 64)).publicKey });
    expect(pinAfter(record(), newer, hostId)).toEqual({ record: newer, changed: true });
    expect(pinAfter(newer, record(), hostId)).toEqual({ record: newer, changed: false });
    expect(pinAfter(record(), record(), hostId)).toEqual({ record: record(), changed: false });
  });

  test("only a valid, newer record without the hybrid suite unpins (a signed rollback)", () => {
    const rollback = record({ seq: 6, suites: { x25519: true, hybrid: false } });
    expect(pinAfter(record(), rollback, hostId)).toEqual({ record: undefined, changed: true });
    expect(pinAfter(undefined, rollback, hostId)).toEqual({ record: undefined, changed: false });
    const forged = rollback.slice();
    forged[forged.length - 1] = (forged[forged.length - 1] ?? 0) ^ 1;
    expect(pinAfter(record(), forged, hostId)).toEqual({ record: record(), changed: false });
  });
});

const refused = (): never => {
  throw new SecureLinkError(CloseCode.StaleSuiteRecord, "stale");
};

describe("dialing with the pin", () => {
  test("a 4414 is retried once with session-pq-eph, on a fresh attempt", async () => {
    const offered: unknown[] = [];
    const result = await dialWithSuite(record(), hostId, T0, async (suite) => {
      offered.push(suite);
      if (offered.length === 1) refused();
      return "session";
    });
    expect(result).toBe("session");
    expect(offered).toEqual([{ kind: "hybrid", kemKey: kem.publicKey }, { kind: "hybrid" }]);
  });

  test("a second refusal is final, named, and nothing falls back to X25519", async () => {
    const offered: unknown[] = [];
    const failed = dialWithSuite(record(), hostId, T0, async (suite) => {
      offered.push(suite);
      return refused();
    });
    await expect(failed).rejects.toBeInstanceOf(PqHandshakeRefusedError);
    expect(offered).toEqual([{ kind: "hybrid", kemKey: kem.publicKey }, { kind: "hybrid" }]);
  });

  test("any other failure is the caller's, untouched and not retried", async () => {
    let calls = 0;
    const other = new SecureLinkError(CloseCode.UnknownDevice, "refused");
    const failed = dialWithSuite(undefined, hostId, T0, async () => {
      calls += 1;
      throw other;
    });
    await expect(failed).rejects.toBe(other);
    expect(calls).toBe(1);
  });
});
