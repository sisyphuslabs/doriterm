import { describe, expect, test } from "bun:test";
import {
  checkHybridReplySize,
  HYBRID_FIRST_BOUNDS,
  HYBRID_PATTERNS,
  HybridKind,
  hybridPrologue,
  isHybridKind,
  kemKeyFor,
  splitHybridFirstMessage,
} from "./hybrid-kinds.ts";
import { prologueFor } from "./identity.ts";
import { checkReplySize, isSessionKind, SessionKind } from "./kinds.ts";
import { kemIdOf, kemKeygen } from "./noise/kem.ts";
import { PayloadError } from "./payloads.ts";

const ofLength = (kind: number, length: number): Uint8Array => {
  const bytes = new Uint8Array(length).map((_, index) => index % 251);
  bytes[0] = kind;
  return bytes;
};
const HOST_ID = "h".repeat(26);

describe("hybrid session kinds", () => {
  test("are 0x05-0x08 with the contract's patterns, and stay unknown to the X25519 kind check", () => {
    expect(Object.values(HybridKind)).toEqual([0x05, 0x06, 0x07, 0x08]);
    expect(HYBRID_PATTERNS).toEqual({ 0x05: "IKhfsskem", 0x06: "IKpsk2hfs", 0x07: "IKpsk2hfs", 0x08: "IKhfs" });
    for (const kind of Object.values(HybridKind)) {
      expect(isHybridKind(kind)).toBe(true);
      expect(isSessionKind(kind)).toBe(false);
    }
    expect(isHybridKind(0x04)).toBe(false);
    expect(isHybridKind(0x09)).toBe(false);
  });

  test("first messages are split only inside their bounds, which are the contract's", () => {
    expect(HYBRID_FIRST_BOUNDS).toEqual({
      0x05: [2425, 6769],
      0x06: [1364, 1601],
      0x07: [1316, 1553],
      0x08: [1305, 1553],
    });
    for (const kind of Object.values(HybridKind)) {
      const [min, max] = HYBRID_FIRST_BOUNDS[kind];
      expect(splitHybridFirstMessage(ofLength(kind, min)).kind).toBe(kind);
      expect(splitHybridFirstMessage(ofLength(kind, max)).kind).toBe(kind);
      expect(() => splitHybridFirstMessage(ofLength(kind, min - 1))).toThrow(PayloadError);
      expect(() => splitHybridFirstMessage(ofLength(kind, max + 1))).toThrow(PayloadError);
    }
    expect(() => splitHybridFirstMessage(ofLength(0x01, 2000))).toThrow(PayloadError);
  });

  test("0x05 carries the kemId before Noise message 1, 0x06 the sid and share, and both enter the prologue", () => {
    const session = ofLength(HybridKind.SessionPq, 3000);
    const split = splitHybridFirstMessage(session);
    if (split.kind !== HybridKind.SessionPq) throw new Error("expected session-pq");
    expect(split.kemId).toEqual(session.subarray(1, 17));
    expect(split.noise).toEqual(session.subarray(17));
    expect(hybridPrologue(HOST_ID, split)).toEqual(prologueFor(HOST_ID, 0x05, split.kemId));

    const pairing = ofLength(HybridKind.PairCodePq, 1400);
    const code = splitHybridFirstMessage(pairing);
    if (code.kind !== HybridKind.PairCodePq) throw new Error("expected pair-code-pq");
    expect(code.sid).toEqual(pairing.subarray(1, 17));
    expect(code.ya).toEqual(pairing.subarray(17, 49));
    expect(code.noise).toEqual(pairing.subarray(49));
    expect(hybridPrologue(HOST_ID, code)).toEqual(prologueFor(HOST_ID, 0x06, pairing.subarray(1, 49)));

    const eph = splitHybridFirstMessage(ofLength(HybridKind.SessionPqEph, 1400));
    expect(hybridPrologue(HOST_ID, eph)).toEqual(prologueFor(HOST_ID, 0x08));
  });

  test("the host's reply bounds: hybrid kinds, and an X25519 kind whose message 1 opted into the record", () => {
    for (const kind of [HybridKind.SessionPq, HybridKind.PairLinkPq, HybridKind.SessionPqEph]) {
      expect(() => checkHybridReplySize(kind, new Uint8Array(2944))).not.toThrow();
      expect(() => checkHybridReplySize(kind, new Uint8Array(2945))).toThrow(PayloadError);
      expect(() => checkHybridReplySize(kind, new Uint8Array(32 + 1104 + 16 + 1349 - 1))).toThrow(PayloadError);
    }
    expect(() => checkHybridReplySize(HybridKind.PairCodePq, new Uint8Array(2976))).not.toThrow();
    expect(() => checkHybridReplySize(HybridKind.PairCodePq, new Uint8Array(2977))).toThrow(PayloadError);
    expect(() => checkReplySize(SessionKind.Session, new Uint8Array(1840), { record: true })).not.toThrow();
    expect(() => checkReplySize(SessionKind.Session, new Uint8Array(1841), { record: true })).toThrow(PayloadError);
    expect(() => checkReplySize(SessionKind.PairCode, new Uint8Array(1872), { record: true })).not.toThrow();
    expect(() => checkReplySize(SessionKind.Session, new Uint8Array(305))).toThrow(PayloadError);
  });
});

describe("choosing the host's static ML-KEM key", () => {
  const current = kemKeygen(new Uint8Array(64).fill(1));
  const previous = kemKeygen(new Uint8Array(64).fill(2));

  test("goes by kemId alone: the current or the previous key, and none for an id the host does not hold", () => {
    expect(kemKeyFor(kemIdOf(current.publicKey), [current, previous])).toBe(current);
    expect(kemKeyFor(kemIdOf(previous.publicKey), [current, previous])).toBe(previous);
    expect(kemKeyFor(kemIdOf(previous.publicKey), [current])).toBeUndefined();
    const other = kemIdOf(current.publicKey).slice();
    other[0] = (other[0] ?? 0) ^ 1;
    expect(kemKeyFor(other, [current, previous])).toBeUndefined();
  });
});
