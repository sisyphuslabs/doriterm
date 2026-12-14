import { describe, expect, test } from "bun:test";
import { blake2s } from "@noble/hashes/blake2.js";
import { utf8 } from "./encoding.ts";
import { prologueFor, x25519FromSecret } from "./identity.ts";
import { Handshake, PROTOCOL_NAMES } from "./noise/handshake.ts";
import { noiseHkdf, SymmetricState } from "./noise/symmetric-state.ts";
import { resumeKeys } from "./resume.ts";
import { rawStaticKey } from "./static-key.ts";

const fill = (byte: number): Uint8Array => new Uint8Array(32).fill(byte);
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const SESSION_SECRET_LABEL = utf8("doriface-session-secret-v1");

/** IK with fixed statics (host 0x01.., device 0x02..), fixed ephemerals (0x03.., 0x04..), hostId "h" x 26, empty payloads. */
async function fixedHandshake() {
  const host = x25519FromSecret(fill(1));
  const prologue = prologueFor("h".repeat(26), 1);
  const initiator = new Handshake({
    pattern: "IK",
    role: "initiator",
    prologue,
    staticKey: rawStaticKey(x25519FromSecret(fill(2))),
    remoteStatic: host.publicKey,
    ephemeralSecret: fill(3),
  });
  const responder = new Handshake({
    pattern: "IK",
    role: "responder",
    prologue,
    staticKey: rawStaticKey(host),
    ephemeralSecret: fill(4),
  });
  await responder.readMessage(await initiator.writeMessage(new Uint8Array(0)));
  await initiator.readMessage(await responder.writeMessage(new Uint8Array(0)));
  return { initiator: initiator.finish(), responder: responder.finish() };
}

describe("session secret and resume keys, known-answer vector", () => {
  test("a fixed handshake gives exactly these values on both ends", async () => {
    const { initiator, responder } = await fixedHandshake();
    expect(hex(initiator.handshakeHash)).toBe("e8f3e8e39a37fb931a3cce1209852096328e49e2164add89f2863d5650b204b8");
    expect(hex(initiator.sessionSecret)).toBe("c57d995739c85276b8e53902da8ca7f8e013f5dd54984bc8800abdb9afa15bca");
    expect(responder.sessionSecret).toEqual(initiator.sessionSecret);
    const keys = resumeKeys(initiator.sessionSecret);
    expect(hex(keys.id)).toBe("3937c45b53f0719a0a5e6b83e59f991c");
    expect(hex(keys.mac)).toBe("8da00d0f9aa00acdd2ca8b84abc5169682b144077b51838088931a62ba5c7ede");
  });

  test("the exported secret is the chaining key's HKDF under its own label, unlike either transport key", () => {
    const ikm = fill(5);
    const state = new SymmetricState(PROTOCOL_NAMES.IK);
    state.mixKey(ikm);
    const [chainingKey] = noiseHkdf(blake2s(utf8(PROTOCOL_NAMES.IK)), ikm, 2);
    if (chainingKey === undefined) throw new Error("no chaining key");
    const [secret] = noiseHkdf(chainingKey, SESSION_SECRET_LABEL, 2);
    const [first, second] = noiseHkdf(chainingKey, new Uint8Array(0), 2);
    if (secret === undefined || first === undefined || second === undefined)
      throw new Error("HKDF returned too few outputs");
    const exported = state.exportSecret(SESSION_SECRET_LABEL);
    expect(exported).toEqual(secret);
    expect(exported).not.toEqual(first);
    expect(exported).not.toEqual(second);
  });
});
