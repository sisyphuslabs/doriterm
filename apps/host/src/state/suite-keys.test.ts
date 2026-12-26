import { hostIdentityFromSecrets, readSuiteRecord } from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrivateStateRefused } from "./private-state-refused.ts";
import { KEM_GRACE_MS, KEM_ROTATE_MS, RECORD_LIFETIME_MS, SuiteKeyStore } from "./suite-keys.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const identity = hostIdentityFromSecrets(fill(1), fill(2));
let dir: string;
let seeds: number;

/** A store at a fixed time whose new seeds are 0x41.., 0x42.., in order, so every value below is reproducible. */
const store = (now: number, requireHybrid = false, rollbackPq = false): SuiteKeyStore =>
  new SuiteKeyStore(dir, identity, { now: () => now, requireHybrid, rollbackPq, seed: () => fill(0x41 + seeds++, 64) });

const read = (record: Uint8Array) => {
  const result = readSuiteRecord(record, { hostId: identity.hostId });
  if (!result.ok) throw new Error(`the host's own record is refused: ${result.reason}`);
  return result.record;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-suite-"));
  seeds = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the host's suite keys", () => {
  test("first use writes an owner-only key file and signs a record naming the current key", () => {
    const suite = store(T0).suite();
    const record = read(suite.record);
    expect(suite.kemKeys.map((pair) => pair.publicKey)).toEqual([record.kemKey]);
    expect([record.seq, record.issuedAt, record.expiresAt]).toEqual([1, T0, T0 + RECORD_LIFETIME_MS]);
    expect([record.suites, record.requireHybrid]).toEqual([{ x25519: true, hybrid: true }, false]);
    if (process.platform !== "win32") expect(statSync(join(dir, "suite-keys.json")).mode & 0o777).toBe(0o600);
  });

  test("the lifetimes are the contract's: a record lives 35 days, a key rotates after 30 and its grace is 7", () => {
    expect([RECORD_LIFETIME_MS, KEM_ROTATE_MS, KEM_GRACE_MS]).toEqual([35 * DAY, 30 * DAY, 7 * DAY]);
  });

  test("a fixed seed and time give exactly this record (known-answer value)", () => {
    expect(createHash("sha256").update(store(T0).suite().record).digest("hex")).toBe(
      "0c70e918943710988bb1bd27b99bf44497ed6e5c6844e75dbec11705ebc054d1",
    );
  });

  test("another store over the same directory holds the same keys and signs the same record", () => {
    const first = store(T0).suite();
    expect(store(T0 + DAY).suite()).toEqual(first);
  });

  test("after 30 days the key rotates: a new key, seq + 1, and the previous key held for its 7-day grace only", () => {
    const before = store(T0).suite();
    const rotatedAt = T0 + KEM_ROTATE_MS;
    const after = store(rotatedAt).suite();
    const record = read(after.record);
    expect([record.seq, record.issuedAt]).toEqual([2, rotatedAt]);
    expect(record.kemKey).not.toEqual(read(before.record).kemKey);
    const replaced = before.kemKeys[0];
    if (replaced === undefined) throw new Error("no key before the rotation");
    expect(after.kemKeys.map((pair) => pair.publicKey)).toEqual([record.kemKey, replaced.publicKey]);
    expect(store(rotatedAt + KEM_GRACE_MS - 1).suite().kemKeys).toHaveLength(2);
    const graceOver = store(rotatedAt + KEM_GRACE_MS).suite();
    expect(graceOver.kemKeys.map((pair) => pair.publicKey)).toEqual([record.kemKey]);
    expect(read(graceOver.record).seq).toBe(2);
  });

  test("turning the require switch on or off signs a new record with a higher seq", () => {
    expect(read(store(T0).suite().record).seq).toBe(1);
    const required = read(store(T0, true).suite().record);
    expect([required.seq, required.requireHybrid]).toEqual([2, true]);
    expect(read(store(T0, true).suite().record).seq).toBe(2);
    expect(read(store(T0, false).suite().record)).toMatchObject({ seq: 3, requireHybrid: false });
  });

  test("turning signed rollback on signs seq + 1 without the hybrid bit while keeping ML-KEM keys, and turning it off re-enables hybrid", () => {
    const initial = store(T0).suite();
    expect(read(initial.record)).toMatchObject({ seq: 1, suites: { x25519: true, hybrid: true } });

    const rolledBack = store(T0, false, true).suite();
    expect(read(rolledBack.record)).toMatchObject({
      seq: 2,
      suites: { x25519: true, hybrid: false },
      requireHybrid: false,
    });
    expect(rolledBack.kemKeys.map((pair) => pair.publicKey)).toEqual(initial.kemKeys.map((pair) => pair.publicKey));
    expect(read(store(T0, false, true).suite().record).seq).toBe(2);

    const restored = store(T0, false, false).suite();
    expect(read(restored.record)).toMatchObject({
      seq: 3,
      suites: { x25519: true, hybrid: true },
      requireHybrid: false,
    });
  });

  test("switching directly from requireHybrid to rollbackPq bumps seq once and clears requireHybrid", () => {
    expect(read(store(T0, true).suite().record)).toMatchObject({ seq: 1, requireHybrid: true });
    const rolledBack = read(store(T0, false, true).suite().record);
    expect(rolledBack).toMatchObject({
      seq: 2,
      suites: { x25519: true, hybrid: false },
      requireHybrid: false,
    });
  });

  test("combining requireHybrid and rollbackPq is refused", () => {
    expect(() => store(T0, true, true)).toThrow("--require-pq cannot be combined with --rollback-pq");
  });

  test("a legacy v1 suite-keys.json without the hybrid field reads with hybrid enabled", () => {
    const first = store(T0).suite();
    const legacy = {
      version: 1,
      seq: 4,
      requireHybrid: false,
      current: { seed: Buffer.from(fill(0x41, 64)).toString("base64url"), createdAt: T0 },
    };
    writeFileSync(join(dir, "suite-keys.json"), JSON.stringify(legacy), { mode: 0o600 });
    const loaded = read(store(T0).suite().record);
    expect(loaded).toMatchObject({ seq: 4, suites: { x25519: true, hybrid: true }, requireHybrid: false });
    expect(loaded.kemKey).toEqual(read(first.record).kemKey);
  });

  test.skipIf(process.platform === "win32")("a key file other users can read is refused, not tightened", () => {
    store(T0).suite();
    chmodSync(join(dir, "suite-keys.json"), 0o644);
    expect(() => store(T0).suite()).toThrow(PrivateStateRefused);
  });

  test.skipIf(process.platform === "win32")(
    "a refused key file: no suite, one log line however often it is asked, and the suite again once the file is fixed",
    () => {
      const first = store(T0).suite();
      chmodSync(join(dir, "suite-keys.json"), 0o644);
      const lines: string[] = [];
      const refusing = new SuiteKeyStore(dir, identity, { now: () => T0, log: (line) => lines.push(line) });
      expect([refusing.available(), refusing.available(), refusing.available()]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("suite keys unavailable");
      chmodSync(join(dir, "suite-keys.json"), 0o600);
      expect(refusing.available()).toEqual(first);
      expect(lines).toHaveLength(1);
    },
  );
});
