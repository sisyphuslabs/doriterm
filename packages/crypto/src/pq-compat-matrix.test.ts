import { describe, expect, test } from "bun:test";
import { utf8 } from "./encoding.ts";
import { HybridKind } from "./hybrid-kinds.ts";
import { SessionKind } from "./kinds.ts";
import { CloseCode } from "./link.ts";
import { kemKeygen } from "./noise/kem.ts";
import { dialWithSuite, earlyAllowed, pinAfter, suiteFor } from "./suite-pin.ts";
import { encodeSuiteRecord, type SuiteRecordInput } from "./suite-record.ts";
import {
  codePairing,
  collect,
  connect,
  established,
  flush,
  host,
  linkPairing,
  settledError,
} from "./testing/secure-link-fixture.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const kemCurrent = kemKeygen(fill(31, 64));
const kemNext = kemKeygen(fill(32, 64));
const early = utf8("hc hello\n");
const ping = utf8("compat-ping");
const fixedRandomness = {
  clientRandomness: { ephemeralSecret: fill(7) },
  hostRandomness: { ephemeralSecret: fill(8) },
};

const makeRecord = (changes: Partial<SuiteRecordInput> = {}): Uint8Array =>
  encodeSuiteRecord(
    {
      hostId: host.hostId,
      seq: 1,
      issuedAt: T0,
      expiresAt: T0 + 30 * DAY,
      suites: { x25519: true, hybrid: true },
      requireHybrid: false,
      kemKey: kemCurrent.publicKey,
      ...changes,
    },
    host.sign.secretKey,
  );

const recordV1 = makeRecord({ seq: 1, kemKey: kemCurrent.publicKey });
const recordV2 = makeRecord({ seq: 2, kemKey: kemNext.publicKey });
const hostSuiteV1 = { record: recordV1, kemKeys: [kemCurrent] };
const hostSuiteGrace = { record: recordV2, kemKeys: [kemNext, kemCurrent] };
const hostSuiteRotated = { record: recordV2, kemKeys: [kemNext] };

const bothFail = (pair: ReturnType<typeof connect>) =>
  Promise.all([settledError(pair.initiator), settledError(pair.responder)]);

describe("PQ negotiation compatibility matrix (#3404)", () => {
  test("v1-v1: classical client and classical host exchange early and transport bytes with no suite record", async () => {
    const pair = await established({ ...fixedRandomness, early });
    expect(pair.clientEnd.sent[0]?.[0]).toBe(SessionKind.Session);
    expect([pair.client.suite, pair.server.suite, pair.client.suiteRecord]).toEqual([undefined, undefined, undefined]);
    const serverInbox = collect(pair.server);
    const clientInbox = collect(pair.client);
    await flush();
    expect(serverInbox).toEqual([early]);
    pair.server.send(ping);
    await flush();
    expect(clientInbox).toEqual([ping]);
  });

  test("v1-v2: classical client dialing a hybrid host receives a reply byte-identical to v1-v1", async () => {
    const v1 = await established({ ...fixedRandomness, early });
    const v1ToV2 = await established({ ...fixedRandomness, early, hostSuite: hostSuiteV1 });
    expect(v1ToV2.hostEnd.sent[0]).toEqual(v1.hostEnd.sent[0]);
    expect(v1ToV2.hostEnd.sent[0]?.byteLength).toBeLessThanOrEqual(304);
    expect([v1ToV2.client.suite, v1ToV2.server.suite, v1ToV2.client.suiteRecord]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("v2-v1: unpinned hybrid-capable client connects over v1 without pinning; a pinned client fails closed", async () => {
    const unpinned = await established({ clientSuite: suiteFor(undefined, host.hostId, T0), early });
    expect(unpinned.clientEnd.sent[0]?.[0]).toBe(SessionKind.Session);
    expect([unpinned.client.suite, unpinned.client.suiteRecord]).toEqual([undefined, undefined]);
    expect(pinAfter(undefined, unpinned.client.suiteRecord, host.hostId)).toEqual({
      record: undefined,
      changed: false,
    });

    const pinnedDial = connect({ clientSuite: suiteFor(recordV1, host.hostId, T0), early });
    const [clientErr, hostErr] = await bothFail(pinnedDial);
    expect([clientErr.code, hostErr.code]).toEqual([CloseCode.CryptoFailure, CloseCode.CryptoFailure]);
  });

  test("v2-v2: opt-in pins hybrid, subsequent dials use 0x05/0x08/0x06/0x07, rotation retries 4414->0x08, signed rollback unpins", async () => {
    let pin: Uint8Array | undefined;
    const first = await established({ hostSuite: hostSuiteV1, clientSuite: suiteFor(pin, host.hostId, T0), early });
    const afterFirst = pinAfter(pin, first.client.suiteRecord, host.hostId);
    expect(afterFirst.changed).toBe(true);
    pin = afterFirst.record;

    const nextSuite = suiteFor(pin, host.hostId, T0);
    expect(earlyAllowed(nextSuite)).toBe(true);
    const hybrid = await established({ hostSuite: hostSuiteV1, clientSuite: nextSuite, early });
    expect(hybrid.clientEnd.sent[0]?.[0]).toBe(HybridKind.SessionPq);
    expect([hybrid.client.suite, hybrid.server.suite]).toEqual(["hybrid", "hybrid"]);

    const expiredSuite = suiteFor(pin, host.hostId, T0 + 31 * DAY);
    expect(earlyAllowed(expiredSuite)).toBe(false);
    const eph = await established({ hostSuite: hostSuiteV1, clientSuite: expiredSuite });
    expect(eph.clientEnd.sent[0]?.[0]).toBe(HybridKind.SessionPqEph);
    const pairCode = await established({
      hostSuite: hostSuiteV1,
      clientSuite: { kind: "hybrid" },
      pairing: codePairing("laptop"),
    });
    const pairLink = await established({
      hostSuite: hostSuiteV1,
      clientSuite: { kind: "hybrid" },
      pairing: linkPairing("phone"),
    });
    expect([pairCode.clientEnd.sent[0]?.[0], pairLink.clientEnd.sent[0]?.[0]]).toEqual([
      HybridKind.PairCodePq,
      HybridKind.PairLinkPq,
    ]);

    const grace = await established({ hostSuite: hostSuiteGrace, clientSuite: suiteFor(pin, host.hostId, T0) });
    expect(grace.server.suite).toBe("hybrid");
    const wireKinds: number[] = [];
    const refreshed = await dialWithSuite(pin, host.hostId, T0, async (suite) => {
      const pair = connect({
        hostSuite: hostSuiteRotated,
        clientSuite: suite,
        ...(earlyAllowed(suite) ? { early } : {}),
      });
      const [client, server] = await Promise.all([pair.initiator, pair.responder]);
      wireKinds.push(pair.clientEnd.sent[0]?.[0] ?? -1);
      return { client, server };
    });
    expect(wireKinds).toEqual([HybridKind.SessionPqEph]);
    expect(refreshed.client.suite).toBe("hybrid");
    pin = pinAfter(pin, refreshed.client.suiteRecord, host.hostId).record;
    expect(pin).toEqual(recordV2);

    const rollbackRecord = makeRecord({ seq: 3, suites: { x25519: true, hybrid: false }, kemKey: kemNext.publicKey });
    const unpinned = pinAfter(pin, rollbackRecord, host.hostId);
    expect(unpinned).toEqual({ record: undefined, changed: true });
    expect(suiteFor(unpinned.record, host.hostId, T0)).toEqual({ kind: "opt-in" });
  });
});
