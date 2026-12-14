import { describe, expect, test } from "bun:test";
import { ed25519FromSecret, hostIdOf } from "../identity.ts";
import { encodeSuiteRecord, readSuiteRecord } from "../suite-record.ts";
import { FIXED, runHybrid } from "../testing/hybrid-handshake-fixture.ts";
import { hexAt, text, loadVectorFile } from "../testing/vector-file.ts";
import { kemIdOf } from "./kem.ts";

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const PING = new TextEncoder().encode("ping");
const vectors = await loadVectorFile("hybrid-handshake.json");

describe("hybrid known-answer vectors (vectors/hybrid-handshake.json)", () => {
  test.each(["IKhfs", "IKpsk2hfs", "IKhfsskem"] as const)("%s gives exactly the recorded bytes", async (pattern) => {
    const expected = (field: string): string => text(vectors, "handshakes", pattern, field);
    const run = await runHybrid({ pattern });
    expect(hex(run.message1)).toBe(expected("message1"));
    expect(hex(run.message2)).toBe(expected("message2"));
    expect(hex(run.initiator.handshakeHash)).toBe(expected("handshakeHash"));
    expect(hex(run.initiator.sessionSecret)).toBe(expected("sessionSecret"));
    expect(hex(run.initiator.send.encryptWithAd(new Uint8Array(0), PING))).toBe(expected("initiatorRecord"));
    expect(hex(run.responder.send.encryptWithAd(new Uint8Array(0), PING))).toBe(expected("responderRecord"));
  });

  test("the host's kemId and its suite record", () => {
    expect(hex(kemIdOf(FIXED.hostKem.publicKey))).toBe(text(vectors, "hostKemId"));
    const signer = ed25519FromSecret(hexAt(vectors, "suiteRecord", "signSecret"));
    const read = readSuiteRecord(hexAt(vectors, "suiteRecord", "bytes"), {
      hostId: hostIdOf(signer.publicKey),
    });
    if (!read.ok) throw new Error(`the recorded suite record is refused: ${read.reason}`);
    expect(read.record.kemKey).toEqual(FIXED.hostKem.publicKey);
    expect(read.record.seq).toBe(7);
    const { signPub: _signPub, kemId: _kemId, ...input } = read.record;
    expect(hex(encodeSuiteRecord(input, signer.secretKey))).toBe(text(vectors, "suiteRecord", "bytes"));
  });
});
