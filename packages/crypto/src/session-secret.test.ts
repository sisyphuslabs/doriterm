import { describe, expect, test } from "bun:test";
import { generateX25519, prologueFor } from "./identity.ts";
import { SessionKind } from "./kinds.ts";
import { Handshake, PROTOCOL_NAMES } from "./noise/handshake.ts";
import { SymmetricState } from "./noise/symmetric-state.ts";
import { encodeResumeRequest, resumeKeys } from "./resume.ts";
import { acceptResume } from "./session-resume.ts";
import { SecuredLink } from "./secured-link.ts";
import { rawStaticKey } from "./static-key.ts";
import { memoryLinkPair } from "./testing/memory-link.ts";
import { established, host } from "./testing/secure-link-fixture.ts";

/** The handshake hash as anyone carrying the bytes computes it: every input is public or sent on the wire. */
function transcriptHash(message1: Uint8Array, message2: Uint8Array): Uint8Array {
  const state = new SymmetricState(PROTOCOL_NAMES.IK);
  state.mixHash(prologueFor(host.hostId, SessionKind.Session));
  state.mixHash(host.noise.publicKey);
  const noise1 = message1.subarray(1);
  state.mixHash(noise1.subarray(0, 32));
  state.mixHash(noise1.subarray(32, 80));
  state.mixHash(noise1.subarray(80));
  state.mixHash(message2.subarray(0, 32));
  state.mixHash(message2.subarray(32));
  return state.handshakeHash;
}

async function finishedPair() {
  const responderKeys = generateX25519();
  const initiator = new Handshake({
    pattern: "IK",
    role: "initiator",
    prologue: new Uint8Array(0),
    staticKey: rawStaticKey(generateX25519()),
    remoteStatic: responderKeys.publicKey,
  });
  const responder = new Handshake({
    pattern: "IK",
    role: "responder",
    prologue: new Uint8Array(0),
    staticKey: rawStaticKey(responderKeys),
  });
  await responder.readMessage(await initiator.writeMessage(new Uint8Array(0)));
  await initiator.readMessage(await responder.writeMessage(new Uint8Array(0)));
  return { initiator: initiator.finish(), responder: responder.finish() };
}

describe("session secret", () => {
  test("both ends of a handshake export the same secret, distinct from the handshake hash and the transport keys", async () => {
    const { initiator, responder } = await finishedPair();
    expect(initiator.sessionSecret.byteLength).toBe(32);
    expect(initiator.sessionSecret).toEqual(responder.sessionSecret);
    expect(initiator.sessionSecret).not.toEqual(initiator.handshakeHash);
    const sealed = initiator.send.encryptWithAd(new Uint8Array(0), new Uint8Array(0));
    expect(responder.receive.decryptWithAd(new Uint8Array(0), sealed)).toEqual(new Uint8Array(0));
  });

  test("differs between two sessions", async () => {
    const a = await finishedPair();
    const b = await finishedPair();
    expect(a.initiator.sessionSecret).not.toEqual(b.initiator.sessionSecret);
  });
});

describe("an established session's resume keys", () => {
  test("match on both ends and come from the session secret, not from the handshake hash", async () => {
    const { client, server } = await established();
    expect(client.resumeKeys).toEqual(server.resumeKeys);
    expect(client.resumeKeys).not.toEqual(resumeKeys(client.handshakeHash));
  });

  test("cannot be rebuilt from transcript-only values: such a resume request is refused", async () => {
    const { clientEnd, hostEnd, client, server } = await established();
    const [message1, message2] = [clientEnd.sent[0], hostEnd.sent[0]];
    if (message1 === undefined || message2 === undefined) throw new Error("no handshake on the wire");
    const hash = transcriptHash(message1, message2);
    expect(hash).toEqual(client.handshakeHash);
    if (!(server instanceof SecuredLink)) throw new Error("expected the session itself");
    const [, other] = memoryLinkPair();
    // The client's position, as the record count on the wire shows it.
    const position = { generation: 1, sent: server.counters.received, received: server.counters.sent };
    expect(server.replayFrom(position.received)).toBeDefined();
    expect(acceptResume(server, other, encodeResumeRequest(resumeKeys(hash), position))).toBe(false);
  });
});
