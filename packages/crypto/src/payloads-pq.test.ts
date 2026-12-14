import { describe, expect, test } from "bun:test";
import { concatBytes, utf8 } from "./encoding.ts";
import {
  decodeHello,
  decodeReplyPayload,
  encodePairingHello,
  encodeReply,
  encodeSessionHello,
  fitLanUrls,
  PayloadError,
} from "./payloads.ts";
import { SUITE_RECORD_LENGTH, SUITE_RECORD_MAX } from "./suite-record.ts";

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const record = new Uint8Array(SUITE_RECORD_LENGTH).fill(7);

describe('the "pq":1 opt-in on message 1', () => {
  test("is a member of the hello line, for a session and a pairing, and reads back", () => {
    const session = encodeSessionHello(undefined, undefined, { pq: true });
    expect(text(session)).toBe('{"v":1,"pq":1}\n');
    expect(decodeHello("IK", session)).toEqual({
      kind: "session",
      early: new Uint8Array(0),
      stream: undefined,
      pq: true,
    });
    expect(decodeHello("IKpsk2", encodePairingHello("phone", undefined, { pq: true }))).toMatchObject({ pq: true });
    expect(decodeHello("IK", encodeSessionHello())).not.toHaveProperty("pq");
  });

  test("a kind that carries no early data refuses early bytes", () => {
    expect(() => decodeHello("IK", encodeSessionHello(utf8("x")), { early: false })).toThrow(PayloadError);
    expect(decodeHello("IK", encodeSessionHello(), { early: false })).toMatchObject({ kind: "session" });
  });
});

describe("a suite record after the reply line", () => {
  test('follows a line that says "pq":1, and is read back only where the client asked for it', () => {
    const reply = encodeReply([], undefined, record);
    const lineEnd = reply.indexOf(0x0a) + 1;
    expect(text(reply.subarray(0, lineEnd))).toBe('{"v":1,"lan":[],"pq":1}\n');
    expect(reply.subarray(lineEnd)).toEqual(record);
    expect(decodeReplyPayload(reply, { record: true })).toEqual({ lanUrls: [], recordBatching: false, record });
    expect(() => decodeReplyPayload(reply)).toThrow(PayloadError);
  });

  test("a reply without one reads as before, asked for or not, and encodes byte for byte as before", () => {
    expect(decodeReplyPayload(encodeReply([]), { record: true })).toEqual({ lanUrls: [], recordBatching: false });
    expect(encodeReply([], undefined, undefined)).toEqual(utf8('{"v":1,"lan":[]}\n'));
  });

  test("is refused past SUITE_RECORD_MAX, and after a line without pq:1", () => {
    const long = new Uint8Array(SUITE_RECORD_MAX + 1);
    expect(() => encodeReply([], undefined, long)).toThrow(PayloadError);
    expect(() => decodeReplyPayload(concatBytes(utf8('{"v":1,"lan":[],"pq":1}\n'), long), { record: true })).toThrow(
      PayloadError,
    );
    expect(() => decodeReplyPayload(concatBytes(utf8('{"v":1,"lan":[]}\n'), record), { record: true })).toThrow(
      PayloadError,
    );
  });

  test("the LAN URLs that fit leave room for the pq member", () => {
    const urls = Array.from({ length: 8 }, (_, index) => `ws://192.168.100.${100 + index}:43210/v1/e2ee`);
    const fitted = fitLanUrls(urls, { pq: true });
    expect(() => encodeReply(fitted, { pq: true }, record)).not.toThrow();
    expect(fitted.length).toBeLessThanOrEqual(fitLanUrls(urls).length);
  });
});
