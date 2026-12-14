import { describe, expect, test } from "bun:test";
import { blake2s } from "@noble/hashes/blake2.js";
import { type ClientSuite, clientFlight } from "./client-flight.ts";
import { answerClientFlight, readClientFlight } from "./host-flight.ts";
import { hostIdentityFromSecrets, x25519FromSecret } from "./identity.ts";
import { kemKeygen } from "./noise/kem.ts";
import { rawStaticKey } from "./static-key.ts";
import { encodeSuiteRecord } from "./suite-record.ts";

const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);
const digest = (bytes: Uint8Array): string => Buffer.from(blake2s(bytes)).toString("hex");
const host = hostIdentityFromSecrets(fill(31), fill(32));
const device = x25519FromSecret(fill(2));
const kem = kemKeygen(fill(21, 64));
const record = encodeSuiteRecord(
  {
    hostId: host.hostId,
    seq: 1,
    issuedAt: 1_800_000_000_000,
    expiresAt: 1_802_592_000_000,
    suites: { x25519: true, hybrid: true },
    requireHybrid: false,
    kemKey: kem.publicKey,
  },
  host.sign.secretKey,
);
const hostRandomness = { ephemeralSecret: fill(4), kem: { ekemMessage: fill(7) } };

/** One full exchange of first messages with fixed keys and randomness: what goes on the wire, both ways. */
async function exchange(suite: ClientSuite, early?: Uint8Array) {
  const flight = await clientFlight(
    { hostId: host.hostId, staticKey: rawStaticKey(device), remoteStatic: host.noise.publicKey, suite, early },
    { ephemeralSecret: fill(3), kem: { seed: fill(5, 64), skemMessage: fill(6) } },
  );
  const hostKey = rawStaticKey(host.noise);
  const read = await readClientFlight(flight.first, host.hostId, hostKey, hostRandomness, { record, kemKeys: [kem] });
  const reply = await answerClientFlight(read, host.hostId, hostKey, undefined, [], hostRandomness, false, record);
  const answered = await flight.reply(reply);
  expect(answered.suiteRecord).toEqual(record);
  return { first: digest(flight.first), reply: digest(reply), kind: flight.first[0], suite: read.suite };
}

describe("negotiation known-answer values (fixed keys and randomness)", () => {
  test('X25519 with the "pq":1 opt-in', async () => {
    expect(await exchange({ kind: "opt-in" })).toEqual({
      first: "e49c59feb5ad2372939d7e8ced9002c3090fe544352f71e0eafef78a61ce8e3d",
      reply: "b69125683e4215dedc5589284cf734b9ed69453cd2f21af3f0fbe48ec194ecd0",
      kind: 0x01,
      suite: "x25519",
    });
  });

  test("session-pq (0x05) with early bytes", async () => {
    const early = new TextEncoder().encode("hc hello\n");
    expect(await exchange({ kind: "hybrid", kemKey: kem.publicKey }, early)).toEqual({
      first: "49cc4f8a4127ac7b0406f3288e2d3e1220a1eefe16692c1a3e5e835e1e198d86",
      reply: "4e27746c1defb943b81c0bafc67654c32370376a2b6657b717a0bd45bf287038",
      kind: 0x05,
      suite: "hybrid",
    });
  });

  test("session-pq-eph (0x08)", async () => {
    expect(await exchange({ kind: "hybrid" })).toEqual({
      first: "0e8e46c219b648bd6e711586af5a2a8c8e6a97161ce8a95891b5e3ad82c12d98",
      reply: "c9b22defe6d4309f157f42c82da64c68f7d2190be9e070bdae4105f9b8c25995",
      kind: 0x08,
      suite: "hybrid",
    });
  });
});
