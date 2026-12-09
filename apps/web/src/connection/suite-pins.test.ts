import { CloseCode, encodeSuiteRecord, generateHostIdentity, kemKeygen, SecureLinkError } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { SuitePins, SuitePinsUnreadableError } from "./suite-pins.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const host = generateHostIdentity();
const kem = kemKeygen();
const record = (seq: number, hybrid = true): Uint8Array =>
  encodeSuiteRecord(
    {
      hostId: host.hostId,
      seq,
      issuedAt: T0,
      expiresAt: T0 + 30 * DAY,
      suites: { x25519: true, hybrid },
      requireHybrid: false,
      kemKey: kem.publicKey,
    },
    host.sign.secretKey,
  );

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

describe("this browser's pins", () => {
  test("a quiet session offers the opt-in to an unpinned host and session-pq-eph to a pinned one", () => {
    const pins = new SuitePins(memoryStorage(), () => T0);
    expect(pins.quietSuite(host.hostId)).toEqual({ kind: "opt-in" });
    pins.remember(host.hostId, record(1));
    expect(pins.get(host.hostId)).toEqual(record(1));
    expect(pins.quietSuite(host.hostId)).toEqual({ kind: "hybrid" });
  });

  test("a dial offers session-pq to a pinned host and, after a 4414, session-pq-eph once", async () => {
    const pins = new SuitePins(memoryStorage(), () => T0);
    pins.remember(host.hostId, record(1));
    const offered: unknown[] = [];
    const opened = await pins.dial(
      host.hostId,
      async (suite) => {
        offered.push(suite);
        if (offered.length === 1) throw new SecureLinkError(CloseCode.StaleSuiteRecord, "stale");
        return { suiteRecord: record(2) };
      },
      (session) => session,
    );
    expect(opened.suiteRecord).toEqual(record(2));
    expect(offered).toEqual([{ kind: "hybrid", kemKey: kem.publicKey }, { kind: "hybrid" }]);
    expect(pins.get(host.hostId)).toEqual(record(2));
  });

  test("only the host's signed rollback unpins", () => {
    const pins = new SuitePins(memoryStorage(), () => T0);
    pins.remember(host.hostId, record(1));
    const forged = record(2, false).slice();
    forged[forged.length - 1] = (forged[forged.length - 1] ?? 0) ^ 1;
    pins.remember(host.hostId, forged);
    expect(pins.get(host.hostId)).toEqual(record(1));
    pins.remember(host.hostId, record(2, false));
    expect(pins.get(host.hostId)).toBeUndefined();
  });

  test.each(["{not json", "null", "[]", '"pins"', `{"${host.hostId}":1}`])(
    "stored pins that do not read (%s) fail closed: no suite, no dial, no rewrite",
    async (stored) => {
      const storage = memoryStorage({ "doriface.suite-pins": stored });
      const pins = new SuitePins(storage, () => T0);
      expect(() => pins.get(host.hostId)).toThrow(SuitePinsUnreadableError);
      expect(() => pins.quietSuite(host.hostId)).toThrow(SuitePinsUnreadableError);
      expect(() => pins.remember(host.hostId, record(1))).toThrow(SuitePinsUnreadableError);
      let dialed = false;
      const dial = pins.dial(
        host.hostId,
        async () => {
          dialed = true;
          return { suiteRecord: record(1) };
        },
        (session) => session,
      );
      await expect(dial).rejects.toThrow(SuitePinsUnreadableError);
      expect(dialed).toBe(false);
      expect(storage.getItem("doriface.suite-pins")).toBe(stored);
    },
  );
});
