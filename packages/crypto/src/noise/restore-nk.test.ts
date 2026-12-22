import { expect, test } from "bun:test";
import { generateX25519, x25519FromSecret } from "../identity.ts";
import { rawStaticKey } from "../static-key.ts";
import { openRestoreNoiseV1 } from "../testing/restore-nk-v1.ts";
import {
  answerRestoreNoise,
  openRestoreNoise,
  RESTORE_FIRST_BYTES,
  RESTORE_FIRST_BYTES_V1,
  RESTORE_SECOND_BYTES,
} from "./restore-nk.ts";

const EMPTY = new Uint8Array();
const flip = (bytes: Uint8Array, at: number): Uint8Array => {
  const changed = bytes.slice();
  changed[at] = (changed[at] ?? 0) ^ 1;
  return changed;
};

test("M7/S5: NK authenticates only the holder, encrypts the lookup, and decrypts one transport reply", async () => {
  const host = rawStaticKey(x25519FromSecret(new Uint8Array(32).fill(2)));
  const request = new TextEncoder().encode("a holder-specific lookup that must not occur on the relay wire");
  const client = openRestoreNoise(host.publicKey);
  const nonce = new Uint8Array(32).fill(4);
  expect([client.first[0], client.first.byteLength]).toEqual([2, RESTORE_FIRST_BYTES]);
  const holder = await answerRestoreNoise(host, client.first, nonce);
  expect(holder.second.byteLength).toBe(RESTORE_SECOND_BYTES);
  const received = client.finish(holder.second);
  expect(received.challenge).toEqual(nonce);
  const frame = received.send.encryptWithAd(EMPTY, request);
  expect(Buffer.from(frame).includes(Buffer.from(request))).toBe(false);
  expect(holder.receive.decryptWithAd(EMPTY, frame)).toEqual(request);
  const reply = holder.send.encryptWithAd(EMPTY, nonce);
  expect(received.receive.decryptWithAd(EMPTY, reply)).toEqual(nonce);
  expect(() => client.finish(holder.second)).toThrow();
});

test("M7: a holder with a different static key cannot authenticate the pre-admission channel", async () => {
  const client = openRestoreNoise(generateX25519().publicKey);
  await expect(answerRestoreNoise(rawStaticKey(generateX25519()), client.first, new Uint8Array(32))).rejects.toThrow();
});

test("a holder still answers a client from before the hybrid handshake (#3404)", async () => {
  const host = rawStaticKey(generateX25519());
  const client = openRestoreNoiseV1(host.publicKey);
  expect(client.first.byteLength).toBe(RESTORE_FIRST_BYTES_V1);
  const nonce = new Uint8Array(32).fill(7);
  const holder = await answerRestoreNoise(host, client.first, nonce);
  const received = client.finish(holder.second);
  expect(received.challenge).toEqual(nonce);
  expect(holder.receive.decryptWithAd(EMPTY, received.send.encryptWithAd(EMPTY, nonce))).toEqual(nonce);
});

test("a changed version, X25519 half or ML-KEM half on either message ends the handshake (#3404)", async () => {
  const host = rawStaticKey(generateX25519());
  const nonce = new Uint8Array(32);
  const { first } = openRestoreNoise(host.publicKey);
  for (const at of [0, 1, 1 + 32, RESTORE_FIRST_BYTES - 1])
    // oxlint-disable-next-line no-await-in-loop -- one changed byte after another
    await expect(answerRestoreNoise(host, flip(first, at), nonce)).rejects.toThrow();
  for (const at of [0, 32, RESTORE_SECOND_BYTES - 1]) {
    const client = openRestoreNoise(host.publicKey);
    // oxlint-disable-next-line no-await-in-loop -- as above, on a fresh handshake
    const { second } = await answerRestoreNoise(host, client.first, nonce);
    expect(() => client.finish(flip(second, at))).toThrow();
  }
});
