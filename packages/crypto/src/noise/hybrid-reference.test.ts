import { describe, expect, test } from "bun:test";
import { x25519 } from "@noble/curves/ed25519.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { concatBytes, utf8 } from "../encoding.ts";
import { prologueFor, x25519FromSecret } from "../identity.ts";
import { FIXED, runHybrid, usesPsk } from "../testing/hybrid-handshake-fixture.ts";
import { type Pattern, PROTOCOL_NAMES } from "./handshake.ts";
import { kemIdOf } from "./kem.ts";
import { SymmetricState } from "./symmetric-state.ts";

const dh = (secret: Uint8Array, pub: Uint8Array): Uint8Array => x25519.getSharedSecret(secret, pub);

/**
 * The v1.14 token order written out step by step from the contract, with the KEM and DH calls made directly on the
 * libraries: an independent account of what `Handshake` must put on the wire and into its key schedule.
 */
function referenceTranscript(pattern: Pattern) {
  const skem = pattern === "IKhfsskem";
  const psk = usesPsk(pattern);
  const ie = x25519FromSecret(FIXED.initiatorEphemeral);
  const re = x25519FromSecret(FIXED.responderEphemeral);
  const state = new SymmetricState(PROTOCOL_NAMES[pattern]);
  const kemId = skem ? kemIdOf(FIXED.hostKem.publicKey) : new Uint8Array(0);
  state.mixHash(prologueFor(FIXED.hostId, 0x08, kemId));
  state.mixHash(FIXED.host.publicKey);

  const message1: Uint8Array[] = [ie.publicKey];
  state.mixHash(ie.publicKey);
  if (psk) state.mixKey(ie.publicKey);
  state.mixKey(dh(ie.secretKey, FIXED.host.publicKey));
  if (skem) {
    const sealed = ml_kem768.encapsulate(FIXED.hostKem.publicKey, FIXED.skemMessage);
    message1.push(state.encryptAndHash(sealed.cipherText));
    state.mixKey(sealed.sharedSecret);
  }
  const e1 = ml_kem768.keygen(FIXED.e1Seed);
  message1.push(state.encryptAndHash(e1.publicKey));
  message1.push(state.encryptAndHash(FIXED.device.publicKey));
  state.mixKey(dh(FIXED.device.secretKey, FIXED.host.publicKey));
  message1.push(state.encryptAndHash(FIXED.payload1));

  const message2: Uint8Array[] = [re.publicKey];
  state.mixHash(re.publicKey);
  if (psk) state.mixKey(re.publicKey);
  state.mixKey(dh(re.secretKey, ie.publicKey));
  const ekem = ml_kem768.encapsulate(e1.publicKey, FIXED.ekemMessage);
  message2.push(state.encryptAndHash(ekem.cipherText));
  state.mixKey(ekem.sharedSecret);
  state.mixKey(dh(re.secretKey, FIXED.device.publicKey));
  if (psk) state.mixKeyAndHash(FIXED.psk);
  message2.push(state.encryptAndHash(FIXED.payload2));

  return {
    message1: concatBytes(...message1),
    message2: concatBytes(...message2),
    handshakeHash: state.handshakeHash,
    sessionSecret: state.exportSecret(utf8("doriface-session-secret-v1")),
  };
}

describe("hybrid handshakes match the contract's token order, step for step", () => {
  test.each(["IKhfs", "IKpsk2hfs", "IKhfsskem"] as const)("%s", async (pattern) => {
    const reference = referenceTranscript(pattern);
    const run = await runHybrid({ pattern });
    expect(run.message1).toEqual(reference.message1);
    expect(run.message2).toEqual(reference.message2);
    expect(run.initiator.handshakeHash).toEqual(reference.handshakeHash);
    expect(run.initiator.sessionSecret).toEqual(reference.sessionSecret);
  });
});
