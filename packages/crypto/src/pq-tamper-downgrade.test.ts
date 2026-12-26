import { describe, expect, test } from "bun:test";
import { concatBytes } from "./encoding.ts";
import { HybridKind } from "./hybrid-kinds.ts";
import { ed25519FromSecret, hostIdOf } from "./identity.ts";
import { SessionKind } from "./kinds.ts";
import { CloseCode, SecureLinkError } from "./link.ts";
import { kemIdOf, kemKeygen } from "./noise/kem.ts";
import { dialWithSuite, PqHandshakeRefusedError, pinAfter, suiteFor } from "./suite-pin.ts";
import { encodeSuiteRecord, type SuiteRecordInput } from "./suite-record.ts";
import { connect, host, settledError, tamperNext } from "./testing/secure-link-fixture.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const kemCurrent = kemKeygen(fill(41, 64));
const kemNext = kemKeygen(fill(42, 64));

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

const bothFail = (pair: ReturnType<typeof connect>) =>
  Promise.all([settledError(pair.initiator), settledError(pair.responder)]);

const flipAt = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = bytes.slice();
  copy[index] = (copy[index] ?? 0) ^ 1;
  return copy;
};

describe("tampered negotiation and downgrade resistance (#3404)", () => {
  test.each([
    ["0x05 -> 0x01", { kind: "hybrid", kemKey: kemCurrent.publicKey } as const, SessionKind.Session],
    ["0x08 -> 0x01", { kind: "hybrid" } as const, SessionKind.Session],
    ["0x01 -> 0x05", { kind: "opt-in" } as const, HybridKind.SessionPq],
  ])("rewriting wire kind byte (%s) fails Noise prologue authentication", async (_label, clientSuite, rewritten) => {
    const pair = connect({
      hostSuite: hostSuiteV1,
      clientSuite,
      tamperHello: (bytes) => {
        const copy = bytes.slice();
        copy[0] = rewritten;
        return copy;
      },
    });
    const [clientErr, hostErr] = await bothFail(pair);
    expect([clientErr.code, hostErr.code]).toEqual([CloseCode.CryptoFailure, CloseCode.CryptoFailure]);
  });

  test("tampering with 0x05 kemId fails with 4414 for an unknown id and 4400 when swapped to another held key", async () => {
    const unknownKem = connect({
      hostSuite: hostSuiteV1,
      clientSuite: { kind: "hybrid", kemKey: kemCurrent.publicKey },
      tamperHello: (bytes) => flipAt(bytes, 1),
    });
    const [uClient, uHost] = await bothFail(unknownKem);
    expect([uClient.code, uHost.code]).toEqual([CloseCode.StaleSuiteRecord, CloseCode.StaleSuiteRecord]);

    const swappedKem = connect({
      hostSuite: hostSuiteGrace,
      clientSuite: { kind: "hybrid", kemKey: kemCurrent.publicKey },
      tamperHello: (bytes) =>
        concatBytes(Uint8Array.of(HybridKind.SessionPq), kemIdOf(kemNext.publicKey), bytes.subarray(17)),
    });
    const [sClient, sHost] = await bothFail(swappedKem);
    expect([sClient.code, sHost.code]).toEqual([CloseCode.CryptoFailure, CloseCode.CryptoFailure]);
  });

  test("bit-flipping encrypted msg1 opt-in payload or msg2 suite-record reply fails AEAD with 4400", async () => {
    const tamperedMsg1 = connect({
      hostSuite: hostSuiteV1,
      clientSuite: { kind: "opt-in" },
      tamperHello: (bytes) => flipAt(bytes, bytes.byteLength - 1),
    });
    const [m1Client, m1Host] = await bothFail(tamperedMsg1);
    expect([m1Client.code, m1Host.code]).toEqual([CloseCode.CryptoFailure, CloseCode.CryptoFailure]);

    const tamperedMsg2 = connect({ hostSuite: hostSuiteV1, clientSuite: { kind: "opt-in" } });
    tamperNext(tamperedMsg2.hostEnd, (bytes) => [flipAt(bytes, bytes.byteLength - 1)]);
    const [m2Client, m2Host] = await bothFail(tamperedMsg2);
    expect([m2Client.code, m2Host.code]).toEqual([CloseCode.CryptoFailure, CloseCode.CryptoFailure]);
  });

  test("forged, wrong-host, stale-seq, or forged-rollback records never alter or clear an existing pin", () => {
    const stranger = ed25519FromSecret(fill(99));
    const wrongHost = encodeSuiteRecord(
      {
        hostId: hostIdOf(stranger.publicKey),
        seq: 99,
        issuedAt: T0,
        expiresAt: T0 + 30 * DAY,
        suites: { x25519: true, hybrid: false },
        requireHybrid: false,
        kemKey: kemNext.publicKey,
      },
      stranger.secretKey,
    );
    const forgedRollback = flipAt(
      makeRecord({ seq: 99, suites: { x25519: true, hybrid: false }, kemKey: kemNext.publicKey }),
      recordV2.byteLength - 1,
    );
    const staleRollback = makeRecord({ seq: 1, suites: { x25519: true, hybrid: false }, kemKey: kemCurrent.publicKey });

    for (const hostile of [wrongHost, forgedRollback, staleRollback]) {
      expect(pinAfter(recordV2, hostile, host.hostId)).toEqual({ record: recordV2, changed: false });
    }
    expect(suiteFor(flipAt(recordV2, 10), host.hostId, T0)).toEqual({ kind: "hybrid" });
  });

  test("repeated 4414 against a pinned client never falls back to v1", async () => {
    const offered: string[] = [];
    const refused = dialWithSuite(recordV1, host.hostId, T0, async (suite) => {
      offered.push(suite.kind);
      throw new SecureLinkError(CloseCode.StaleSuiteRecord, "forced stale");
    });
    await expect(refused).rejects.toBeInstanceOf(PqHandshakeRefusedError);
    expect(offered).toEqual(["hybrid", "hybrid"]);
  });
});
