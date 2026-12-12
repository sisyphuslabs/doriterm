import { expect, test } from "bun:test";
import { MAX_MESSAGE, TAG_LENGTH } from "./noise/cipher-state.ts";
import {
  decodeRestoreFrame,
  encodeRestoreFrame,
  RESTORE_BLOB_BUCKETS,
  RESTORE_RESPONSE_BYTES,
} from "./restore-frames.ts";

test("every restore blob bucket fits one response frame with its envelope", () => {
  const json = { t: "blob", mesh: "a".repeat(26), version: Number.MAX_SAFE_INTEGER, epoch: Number.MAX_SAFE_INTEGER };
  for (const size of RESTORE_BLOB_BUCKETS) {
    const blob = new Uint8Array(size).fill(7);
    const frame = encodeRestoreFrame("response", json, blob);
    expect(frame.byteLength + TAG_LENGTH).toBe(RESTORE_RESPONSE_BYTES);
    expect(decodeRestoreFrame("response", frame)).toEqual({ json, data: blob });
  }
});

test("a value with no JSON text is refused before a frame is built, with a valid control", () => {
  for (const json of [undefined, () => {}, Symbol("restore")]) {
    expect(() => encodeRestoreFrame("request", json)).toThrow(TypeError);
    expect(() => encodeRestoreFrame("response", json, new Uint8Array(4096))).toThrow(TypeError);
  }
  expect(decodeRestoreFrame("request", encodeRestoreFrame("request", null)).json).toBeNull();
});

test("a restore response is one Noise transport message", () => {
  expect(RESTORE_RESPONSE_BYTES).toBeLessThanOrEqual(MAX_MESSAGE);
});
