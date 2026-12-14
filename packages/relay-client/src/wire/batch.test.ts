import { describe, expect, test } from "bun:test";
import {
  BATCH_LENGTH_BYTES,
  batchBytes,
  decodeBatch,
  decodeMux,
  encodeBatch,
  encodeClose,
  encodeCredit,
  encodeData,
  encodeOpen,
  MUX_HEADER_BYTES,
  MuxError,
  MuxType,
  RELAY_MESSAGE_CAP,
} from "./index.ts";

const payloadOf = (batch: Uint8Array): Uint8Array => batch.subarray(MUX_HEADER_BYTES);

/** A BATCH payload built by hand, so a test can make an entry's length prefix lie about its bytes. */
function rawPayload(...entries: readonly (readonly [length: number, bytes: Uint8Array])[]): Uint8Array {
  const out = new Uint8Array(entries.reduce((sum, [, bytes]) => sum + BATCH_LENGTH_BYTES + bytes.byteLength, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [length, bytes] of entries) {
    view.setUint32(at, length, true);
    out.set(bytes, at + BATCH_LENGTH_BYTES);
    at += BATCH_LENGTH_BYTES + bytes.byteLength;
  }
  return out;
}

describe("BATCH frames (contract v1.13)", () => {
  test("one frame round-trips with the documented layout", () => {
    const data = encodeData(7, new Uint8Array([0xaa, 0xbb]));
    const batch = encodeBatch([data]);
    expect([...batch]).toEqual([8, 0, 0, 0, 0, 7, 0, 0, 0, ...data]);
    expect(decodeMux(batch)).toEqual({ type: MuxType.Batch, sessionId: 0, payload: payloadOf(batch) });
    expect(decodeBatch(payloadOf(batch))).toEqual([data]);
  });

  test("two and many frames round-trip in order", () => {
    const two = [encodeOpen(1), encodeClose(1, 4404)];
    expect(decodeBatch(payloadOf(encodeBatch(two)))).toEqual(two);
    const many = Array.from({ length: 50 }, (_, index) =>
      index % 2 === 0 ? encodeData(index, crypto.getRandomValues(new Uint8Array(index))) : encodeCredit(index, index),
    );
    const decoded = decodeBatch(payloadOf(encodeBatch(many)));
    expect(decoded).toEqual(many);
    expect(decoded.map((frame) => decodeMux(frame).sessionId)).toEqual(many.map((_, index) => index));
  });

  test("a BATCH of exactly the relay's message cap is allowed and one byte more is refused", () => {
    const fill = RELAY_MESSAGE_CAP - batchBytes(2, 2 * MUX_HEADER_BYTES);
    const fits = [encodeData(1, new Uint8Array(fill)), encodeData(2, new Uint8Array(0))];
    const batch = encodeBatch(fits);
    expect(batch.byteLength).toBe(RELAY_MESSAGE_CAP);
    expect(decodeBatch(payloadOf(batch))).toEqual(fits);
    expect(() => encodeBatch([encodeData(1, new Uint8Array(fill + 1)), encodeData(2, new Uint8Array(0))])).toThrow(
      MuxError,
    );
  });

  test("encoding refuses an empty list, a headerless frame and a nested BATCH", () => {
    expect(() => encodeBatch([])).toThrow(MuxError);
    expect(() => encodeBatch([new Uint8Array([2, 0, 0, 0])])).toThrow(MuxError);
    expect(() => encodeBatch([encodeOpen(1), encodeBatch([encodeOpen(2)])])).toThrow(MuxError);
  });

  test("decoding refuses every malformed payload as a whole", () => {
    const open = encodeOpen(3);
    const nested = encodeBatch([open]);
    const bad: Uint8Array[] = [
      new Uint8Array(0),
      new Uint8Array([5, 0]),
      rawPayload([MUX_HEADER_BYTES - 1, new Uint8Array(MUX_HEADER_BYTES - 1)]),
      rawPayload([open.byteLength + 1, open]),
      new Uint8Array([...rawPayload([open.byteLength, open]), 0]),
      new Uint8Array([...rawPayload([open.byteLength, open]), 0, 0, 0, 0]),
      rawPayload([open.byteLength, open], [nested.byteLength, nested]),
      new Uint8Array(RELAY_MESSAGE_CAP - MUX_HEADER_BYTES + 1),
    ];
    for (const payload of bad) expect(() => decodeBatch(payload)).toThrow(MuxError);
  });

  test("a BATCH off sessionId 0 is refused", () => {
    const batch = encodeBatch([encodeOpen(1)]);
    batch[1] = 1;
    expect(() => decodeMux(batch)).toThrow(MuxError);
  });
});
