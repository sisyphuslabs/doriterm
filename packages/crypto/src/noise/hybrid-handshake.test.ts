import { describe, expect, test } from "bun:test";
import { prologueFor } from "../identity.ts";
import { fill, FIXED, runHybrid } from "../testing/hybrid-handshake-fixture.ts";
import { Handshake, type Pattern } from "./handshake.ts";
import { kemIdOf, kemKeygen } from "./kem.ts";
import { rawStaticKey } from "../static-key.ts";

const HYBRID: readonly Pattern[] = ["IKhfs", "IKpsk2hfs", "IKhfsskem"];
const SEALED_X25519 = 32 + 16;
const SEALED_KEM_KEY = 1184 + 16;
const SEALED_KEM_CIPHERTEXT = 1088 + 16;

const flipAt =
  (at: number) =>
  (bytes: Uint8Array): Uint8Array => {
    const copy = bytes.slice();
    copy[at] = (copy[at] ?? 0) ^ 1;
    return copy;
  };

const makeSkem = (role: "initiator" | "responder", kem: boolean): Handshake =>
  new Handshake({
    pattern: "IKhfsskem",
    role,
    prologue: new Uint8Array(0),
    staticKey: rawStaticKey(role === "initiator" ? FIXED.device : FIXED.host),
    remoteStatic: role === "initiator" ? FIXED.host.publicKey : undefined,
    remoteKem: role === "initiator" && kem ? FIXED.hostKem.publicKey : undefined,
    localKem: role === "responder" && kem ? FIXED.hostKem.secretKey : undefined,
  });

describe("hybrid handshakes", () => {
  test.each(HYBRID)("%s: both ends hold the same keys, and the messages are the contract's sizes", async (pattern) => {
    const run = await runHybrid({ pattern });
    expect(run.initiator.sessionSecret).toEqual(run.responder.sessionSecret);
    expect(run.initiator.handshakeHash).toEqual(run.responder.handshakeHash);
    const sealed = run.initiator.send.encryptWithAd(new Uint8Array(0), Uint8Array.of(1, 2, 3));
    expect(run.responder.receive.decryptWithAd(new Uint8Array(0), sealed)).toEqual(Uint8Array.of(1, 2, 3));
    const skem = pattern === "IKhfsskem" ? SEALED_KEM_CIPHERTEXT : 0;
    expect(run.message1.byteLength).toBe(32 + skem + SEALED_KEM_KEY + SEALED_X25519 + FIXED.payload1.byteLength + 16);
    expect(run.message2.byteLength).toBe(32 + SEALED_KEM_CIPHERTEXT + FIXED.payload2.byteLength + 16);
  });

  test.each(HYBRID)("%s: every ML-KEM secret reaches the keys", async (pattern) => {
    const base = await runHybrid({ pattern });
    const otherE1 = await runHybrid({ pattern, e1Seed: fill(15, 64) });
    const otherEkem = await runHybrid({ pattern, ekemMessage: fill(17) });
    expect(otherE1.initiator.sessionSecret).not.toEqual(base.initiator.sessionSecret);
    expect(otherEkem.initiator.sessionSecret).not.toEqual(base.initiator.sessionSecret);
    if (pattern !== "IKhfsskem") return;
    const otherSkem = await runHybrid({ pattern, skemMessage: fill(16) });
    expect(otherSkem.initiator.sessionSecret).not.toEqual(base.initiator.sessionSecret);
  });
});

describe("a hybrid handshake fails closed", () => {
  test.each([
    ["IKhfs", "IKhfsskem"],
    ["IKhfsskem", "IKhfs"],
    ["IKhfs", "IK"],
    ["IK", "IKhfs"],
    ["IKpsk2hfs", "IKpsk2"],
    ["IKpsk2", "IKpsk2hfs"],
  ] as const)("when the initiator speaks %s and the responder expects %s", async (pattern, responderPattern) => {
    await expect(runHybrid({ pattern, responderPattern })).rejects.toThrow();
  });

  test("when the prologue differs: another kind byte, or another kemId", async () => {
    const kemId = kemIdOf(FIXED.hostKem.publicKey);
    const flipped = flipAt(0)(kemId);
    await expect(runHybrid({ pattern: "IKhfs", responderPrologue: prologueFor(FIXED.hostId, 0x05) })).rejects.toThrow();
    const skem = { pattern: "IKhfsskem", kind: 0x05 } as const;
    await expect(
      runHybrid({ ...skem, responderPrologue: prologueFor(FIXED.hostId, 0x05, kemId) }),
    ).resolves.toBeDefined();
    await expect(runHybrid({ ...skem, responderPrologue: prologueFor(FIXED.hostId, 0x05, flipped) })).rejects.toThrow();
  });

  test("when any byte of a KEM token is flipped", async () => {
    const e1At = 32 + SEALED_KEM_CIPHERTEXT + 10;
    await expect(
      runHybrid({ pattern: "IKhfsskem", tamper: (i, b) => (i === 0 ? flipAt(40)(b) : b) }),
    ).rejects.toThrow();
    await expect(
      runHybrid({ pattern: "IKhfsskem", tamper: (i, b) => (i === 0 ? flipAt(e1At)(b) : b) }),
    ).rejects.toThrow();
    await expect(runHybrid({ pattern: "IKhfs", tamper: (i, b) => (i === 0 ? flipAt(40)(b) : b) })).rejects.toThrow();
    await expect(runHybrid({ pattern: "IKhfs", tamper: (i, b) => (i === 1 ? flipAt(40)(b) : b) })).rejects.toThrow();
    await expect(
      runHybrid({ pattern: "IKpsk2hfs", tamper: (i, b) => (i === 1 ? flipAt(40)(b) : b) }),
    ).rejects.toThrow();
  });

  test("when a message is cut inside a KEM token", async () => {
    await expect(
      runHybrid({ pattern: "IKhfs", tamper: (i, b) => (i === 0 ? b.subarray(0, 600) : b) }),
    ).rejects.toThrow();
    await expect(
      runHybrid({ pattern: "IKhfs", tamper: (i, b) => (i === 1 ? b.subarray(0, 600) : b) }),
    ).rejects.toThrow();
  });

  test("when the responder decapsulates with another static ML-KEM secret", async () => {
    const other = kemKeygen(fill(10, 64));
    await expect(runHybrid({ pattern: "IKhfsskem", localKem: other.secretKey })).rejects.toThrow();
  });

  test("IKhfsskem needs the host's ML-KEM key on the initiator and its secret on the responder", async () => {
    expect(() => makeSkem("initiator", false)).toThrow();
    const message1 = await makeSkem("initiator", true).writeMessage(new Uint8Array(0));
    await expect(makeSkem("responder", false).readMessage(message1)).rejects.toThrow();
    await expect(makeSkem("responder", true).readMessage(message1)).resolves.toBeDefined();
  });
});
