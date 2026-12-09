import { CloseCode, encodeSuiteRecord, generateHostIdentity, kemKeygen, SecureLinkError } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import { type KeyValueStore, memoryStore } from "../storage/idb.ts";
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

const refused: KeyValueStore = {
  get: () => Promise.reject(new DOMException("IndexedDB is not available", "SecurityError")),
  put: () => Promise.reject(new DOMException("IndexedDB is not available", "SecurityError")),
};

describe("this browser's pins", () => {
  test("a quiet session offers the opt-in to an unpinned host and session-pq-eph to a pinned one", async () => {
    const pins = new SuitePins(memoryStore(), () => T0);
    expect(await pins.quietSuite(host.hostId)).toEqual({ kind: "opt-in" });
    await pins.remember(host.hostId, record(1));
    expect(await pins.get(host.hostId)).toEqual(record(1));
    expect(await pins.quietSuite(host.hostId)).toEqual({ kind: "hybrid" });
  });

  test("a dial offers session-pq to a pinned host and, after a 4414, session-pq-eph once", async () => {
    const pins = new SuitePins(memoryStore(), () => T0);
    await pins.remember(host.hostId, record(1));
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
    expect(await pins.get(host.hostId)).toEqual(record(2));
  });

  test("only the host's signed rollback unpins", async () => {
    const pins = new SuitePins(memoryStore(), () => T0);
    await pins.remember(host.hostId, record(1));
    const forged = record(2, false).slice();
    forged[forged.length - 1] = (forged[forged.length - 1] ?? 0) ^ 1;
    await pins.remember(host.hostId, forged);
    expect(await pins.get(host.hostId)).toEqual(record(1));
    await pins.remember(host.hostId, record(2, false));
    expect(await pins.get(host.hostId)).toBeUndefined();
  });

  test.each<[string, unknown]>([
    ["a string", "pin"],
    ["an object", { record: [1, 2] }],
    ["a number", 1],
    ["another byte view", new Uint16Array(4)],
  ])("a pin entry that is %s fails closed: no suite, no dial, the entry kept", async (_what, entry) => {
    const store = memoryStore();
    await store.put(`suite-pin:${host.hostId}`, entry);
    const pins = new SuitePins(store, () => T0);
    await expect(pins.quietSuite(host.hostId)).rejects.toThrow(SuitePinsUnreadableError);
    await expect(pins.remember(host.hostId, record(1))).rejects.toThrow(SuitePinsUnreadableError);
    let dialed = false;
    await expect(
      pins.dial(
        host.hostId,
        async () => {
          dialed = true;
          return { suiteRecord: record(1) };
        },
        (session) => session,
      ),
    ).rejects.toThrow(SuitePinsUnreadableError);
    expect(dialed).toBe(false);
    expect(await store.get(`suite-pin:${host.hostId}`)).toBe(entry);
  });

  test("storage that is missing or refused fails closed too: the dial rejects and nothing is dialed", async () => {
    const pins = new SuitePins(refused, () => T0);
    let dialed = false;
    await expect(
      pins.dial(
        host.hostId,
        async () => {
          dialed = true;
          return { suiteRecord: record(1) };
        },
        (session) => session,
      ),
    ).rejects.toThrow("IndexedDB is not available");
    await expect(pins.quietSuite(host.hostId)).rejects.toThrow("IndexedDB is not available");
    expect(dialed).toBe(false);
  });
});
