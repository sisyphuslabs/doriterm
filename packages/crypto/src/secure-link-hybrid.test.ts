import { describe, expect, test } from "bun:test";
import { HybridKind } from "./hybrid-kinds.ts";
import { SessionKind } from "./kinds.ts";
import { CloseCode } from "./link.ts";
import { kemKeygen } from "./noise/kem.ts";
import { encodeSuiteRecord } from "./suite-record.ts";
import {
  acceptAll,
  codePairing,
  collect,
  established,
  flush,
  hellos,
  host,
  linkPairing,
  settledError,
  connect,
} from "./testing/secure-link-fixture.ts";

const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const kemCurrent = kemKeygen(fill(21, 64));
const kemPrevious = kemKeygen(fill(22, 64));
const record = encodeSuiteRecord(
  {
    hostId: host.hostId,
    seq: 1,
    issuedAt: 1_800_000_000_000,
    expiresAt: 1_800_000_000_000 + 30 * 86_400_000,
    suites: { x25519: true, hybrid: true },
    requireHybrid: false,
    kemKey: kemCurrent.publicKey,
  },
  host.sign.secretKey,
);
const hostSuite = { record, kemKeys: [kemCurrent] };
const fixedRandomness = {
  clientRandomness: { ephemeralSecret: fill(3) },
  hostRandomness: { ephemeralSecret: fill(4) },
};
const early = new TextEncoder().encode("hc hello\n");
/** A handshake both ends of which fail: each end's error, client first. */
const bothFail = (pair: ReturnType<typeof connect>) =>
  Promise.all([settledError(pair.initiator), settledError(pair.responder)]);

describe("a host that publishes a suite record", () => {
  test("answers a client that did not opt in byte for byte as a host without one", async () => {
    const plain = await established(fixedRandomness);
    const publishing = await established({ ...fixedRandomness, hostSuite });
    expect(publishing.hostEnd.sent[0]).toEqual(plain.hostEnd.sent[0]);
    expect(publishing.client.suiteRecord).toBeUndefined();
  });

  test('hands its record to a client that sent "pq":1, on an X25519 session', async () => {
    const { client, server } = await established({ hostSuite, clientSuite: { kind: "opt-in" } });
    expect(client.suiteRecord).toEqual(record);
    expect([client.suite, server.suite]).toEqual([undefined, undefined]);
    expect(hellos.at(-1)).toMatchObject({ kind: SessionKind.Session, suite: "x25519" });
  });

  test("a client that opts in to a host without records connects as before, with no record", async () => {
    const { client } = await established({ clientSuite: { kind: "opt-in" } });
    expect(client.suiteRecord).toBeUndefined();
    expect(client.suite).toBeUndefined();
  });
});

describe("a hybrid session", () => {
  test("0x05 with the record's key: both ends hybrid, the early bytes protected, the record in message 2", async () => {
    const pair = await established({ hostSuite, clientSuite: { kind: "hybrid", kemKey: kemCurrent.publicKey }, early });
    expect(pair.clientEnd.sent[0]?.[0]).toBe(HybridKind.SessionPq);
    expect([pair.client.suite, pair.server.suite]).toEqual(["hybrid", "hybrid"]);
    expect([pair.client.kind, pair.server.kind]).toEqual([SessionKind.Session, SessionKind.Session]);
    expect(pair.client.suiteRecord).toEqual(record);
    expect(hellos.at(-1)).toMatchObject({ kind: SessionKind.Session, suite: "hybrid" });
    const received = collect(pair.server);
    await flush();
    expect(received).toEqual([early]);
  });

  test("0x08 without a key: hybrid with no early bytes, and early bytes are refused before anything is sent", async () => {
    const pair = await established({ hostSuite, clientSuite: { kind: "hybrid" } });
    expect(pair.clientEnd.sent[0]?.[0]).toBe(HybridKind.SessionPqEph);
    expect([pair.client.suite, pair.server.suite]).toEqual(["hybrid", "hybrid"]);
    const refused = connect({ hostSuite, clientSuite: { kind: "hybrid" }, early });
    const [refusedError] = await bothFail(refused);
    expect(refusedError.code).toBe(CloseCode.CryptoFailure);
    expect(refused.clientEnd.sent.length).toBe(0);
  });

  test("0x05 naming a key the host no longer holds is closed with 4414; the previous key still works in its grace", async () => {
    const stale = connect({ hostSuite, clientSuite: { kind: "hybrid", kemKey: kemPrevious.publicKey } });
    const [staleClient, staleHost] = await bothFail(stale);
    expect([staleClient.code, staleHost.code]).toEqual([CloseCode.StaleSuiteRecord, CloseCode.StaleSuiteRecord]);
    expect(stale.hostEnd.sent.length).toBe(0);
    const rotating = { record, kemKeys: [kemCurrent, kemPrevious] };
    const grace = await established({
      hostSuite: rotating,
      clientSuite: { kind: "hybrid", kemKey: kemPrevious.publicKey },
    });
    expect(grace.server.suite).toBe("hybrid");
  });

  test("a host without records closes a hybrid kind as an unknown kind (4400)", async () => {
    const pair = connect({ clientSuite: { kind: "hybrid", kemKey: kemCurrent.publicKey } });
    const [clientError] = await bothFail(pair);
    expect(clientError.code).toBe(CloseCode.CryptoFailure);
  });

  test("the host's authorization sees the suite, so it can refuse an X25519 kind from a device that went hybrid", async () => {
    const refuseX25519 = {
      authorize: (hello: Parameters<typeof acceptAll>[0]) => {
        acceptAll(hello);
        return hello.suite === "hybrid" ? { accept: true as const } : { accept: false as const };
      },
    };
    const classic = connect({ ...refuseX25519, hostSuite, clientSuite: { kind: "opt-in" } });
    const [classicError] = await bothFail(classic);
    expect(classicError.code).toBe(CloseCode.UnknownDevice);
    const hybrid = await established({ ...refuseX25519, hostSuite, clientSuite: { kind: "hybrid" } });
    expect(hybrid.server.suite).toBe("hybrid");
  });
});

describe("a hybrid pairing", () => {
  test("by link (0x07) and by typed code (0x06): paired, hybrid, the record handed over", async () => {
    const link = await established({ hostSuite, clientSuite: { kind: "hybrid" }, pairing: linkPairing("phone") });
    expect(link.clientEnd.sent[0]?.[0]).toBe(HybridKind.PairLinkPq);
    expect([link.server.kind, link.server.suite, link.server.peerName]).toEqual([
      SessionKind.PairLink,
      "hybrid",
      "phone",
    ]);
    expect(link.client.suiteRecord).toEqual(record);
    const code = await established({ hostSuite, clientSuite: { kind: "hybrid" }, pairing: codePairing("tablet") });
    expect(code.clientEnd.sent[0]?.[0]).toBe(HybridKind.PairCodePq);
    expect([code.server.kind, code.server.suite]).toEqual([SessionKind.PairCode, "hybrid"]);
  });
});
