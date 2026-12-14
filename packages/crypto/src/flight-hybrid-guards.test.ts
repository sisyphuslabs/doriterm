import { describe, expect, test } from "bun:test";
import { clientFlight } from "./client-flight.ts";
import { concatBytes } from "./encoding.ts";
import { answerClientFlight, readClientFlight } from "./host-flight.ts";
import { HybridKind } from "./hybrid-kinds.ts";
import { generateHostIdentity, generateX25519, prologueFor } from "./identity.ts";
import { Handshake } from "./noise/handshake.ts";
import { kemKeygen } from "./noise/kem.ts";
import { encodeSessionHello } from "./payloads.ts";
import { rawStaticKey } from "./static-key.ts";
import { encodeSuiteRecord } from "./suite-record.ts";

const host = generateHostIdentity();
const hostKey = rawStaticKey(host.noise);
const device = rawStaticKey(generateX25519());
const kem = kemKeygen();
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
const hostSuite = { record, kemKeys: [kem] };
const dial = { hostId: host.hostId, staticKey: device, remoteStatic: host.noise.publicKey };

describe("guards a well-behaved peer never meets", () => {
  test("the host refuses early bytes on session-pq-eph (0x08), whoever built the message", async () => {
    const handshake = new Handshake({
      pattern: "IKhfs",
      role: "initiator",
      prologue: prologueFor(host.hostId, HybridKind.SessionPqEph),
      staticKey: device,
      remoteStatic: host.noise.publicKey,
    });
    const message1 = await handshake.writeMessage(encodeSessionHello(new TextEncoder().encode("hc hello\n")));
    const first = concatBytes(Uint8Array.of(HybridKind.SessionPqEph), message1);
    await expect(readClientFlight(first, host.hostId, hostKey, {}, hostSuite)).rejects.toThrow("no early bytes");
  });

  test("a client that did not opt in refuses a reply that carries a record", async () => {
    const flight = await clientFlight(dial);
    const read = await readClientFlight(flight.first, host.hostId, hostKey, {}, hostSuite);
    const forced = { ...read, hello: { ...read.hello, pq: true as const } };
    const reply = await answerClientFlight(forced, host.hostId, hostKey, undefined, [], {}, false, record);
    await expect(flight.reply(reply)).rejects.toThrow();
  });
});
