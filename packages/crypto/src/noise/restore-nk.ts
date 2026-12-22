import { x25519 } from "@noble/curves/ed25519.js";
import { concatBytes, utf8 } from "../encoding.ts";
import { generateX25519, type KeyPair } from "../identity.ts";
import type { StaticKey } from "../static-key.ts";
import { type CipherState, TAG_LENGTH } from "./cipher-state.ts";
import {
  receiveEncapsulation,
  receiveKemKey,
  SEALED_KEM_CIPHERTEXT_LENGTH,
  SEALED_KEM_KEY_LENGTH,
  sendEncapsulation,
  sendKemKey,
} from "./kem-tokens.ts";
import { SymmetricState } from "./symmetric-state.ts";

/**
 * Noise NK for the anonymous passkey restore, hybrid since #3404 with `noise_hfs_spec`'s tokens:
 *
 *   -> version || e, es, e1     <- e, ee, ekem1
 *
 * A client that lost its storage knows a holder only by its X25519 key, so the ML-KEM key is the client's own, fresh for
 * each handshake: what crosses the relay stays secret unless both X25519 and ML-KEM-768 break, while the holder is
 * authenticated by its X25519 key as before. A holder also answers version 1 (NK alone, no version byte), which it tells
 * apart by its length; a client only ever offers version 2.
 */
const VERSION = 2;
const PROTOCOL = "Noise_NKhfs_25519+MLKEM768_ChaChaPoly_BLAKE2s";
const PROLOGUE = concatBytes(utf8("doriterm restore v2"), Uint8Array.of(VERSION));
const PROTOCOL_V1 = "Noise_NK_25519_ChaChaPoly_BLAKE2s";
const PROLOGUE_V1 = utf8("doriterm restore v1");
const EMPTY = new Uint8Array(0);
const KEY_BYTES = 32;
const E_AT = 1;
const E1_AT = E_AT + KEY_BYTES;
const PAYLOAD_AT = E1_AT + SEALED_KEM_KEY_LENGTH;
export const RESTORE_CHALLENGE_BYTES = 32;
export const RESTORE_FIRST_BYTES = PAYLOAD_AT + TAG_LENGTH;
export const RESTORE_FIRST_BYTES_V1 = KEY_BYTES + TAG_LENGTH;
export const RESTORE_SECOND_BYTES = KEY_BYTES + SEALED_KEM_CIPHERTEXT_LENGTH + TAG_LENGTH + RESTORE_CHALLENGE_BYTES;

interface Ciphers {
  readonly send: CipherState;
  readonly receive: CipherState;
}

function initialize(protocol: string, prologue: Uint8Array, holderKey: Uint8Array): SymmetricState {
  const state = new SymmetricState(protocol);
  state.mixHash(prologue);
  state.mixHash(holderKey);
  return state;
}

/** There is no initiator static key to reveal to the holder or restore. */
export function openRestoreNoise(holderKey: Uint8Array): {
  readonly first: Uint8Array;
  finish(second: Uint8Array): Ciphers & { readonly challenge: Uint8Array };
} {
  const state = initialize(PROTOCOL, PROLOGUE, holderKey);
  const ephemeral = generateX25519();
  state.mixHash(ephemeral.publicKey);
  state.mixKey(x25519.getSharedSecret(ephemeral.secretKey, holderKey));
  const kem = sendKemKey(state);
  const first = concatBytes(Uint8Array.of(VERSION), ephemeral.publicKey, kem.sealed, state.encryptAndHash(EMPTY));
  let finished = false;
  return {
    first,
    finish(second) {
      if (finished) throw new Error("the restore handshake has ended");
      finished = true;
      if (second.byteLength !== RESTORE_SECOND_BYTES) throw new Error("invalid restore handshake response");
      const peer = second.subarray(0, KEY_BYTES);
      state.mixHash(peer);
      state.mixKey(x25519.getSharedSecret(ephemeral.secretKey, peer));
      const challengeAt = KEY_BYTES + SEALED_KEM_CIPHERTEXT_LENGTH;
      receiveEncapsulation(state, second.subarray(KEY_BYTES, challengeAt), kem.secretKey);
      const challenge = state.decryptAndHash(second.subarray(challengeAt));
      const [send, receive] = state.split();
      return { challenge, send, receive };
    },
  };
}

/** The holder's side of the first message: its state so far, the client's X25519 key and, in version 2, its ML-KEM key. */
async function readFirst(
  holder: StaticKey,
  first: Uint8Array,
): Promise<{ readonly state: SymmetricState; readonly peer: Uint8Array; readonly kemKey: Uint8Array | undefined }> {
  const legacy = first.byteLength === RESTORE_FIRST_BYTES_V1;
  if (!legacy && (first.byteLength !== RESTORE_FIRST_BYTES || first[0] !== VERSION))
    throw new Error("invalid restore handshake request");
  const state = legacy
    ? initialize(PROTOCOL_V1, PROLOGUE_V1, holder.publicKey)
    : initialize(PROTOCOL, PROLOGUE, holder.publicKey);
  const peer = legacy ? first.subarray(0, KEY_BYTES) : first.subarray(E_AT, E1_AT);
  state.mixHash(peer);
  state.mixKey(await holder.dh(peer));
  const kemKey = legacy ? undefined : receiveKemKey(state, first.subarray(E1_AT, PAYLOAD_AT));
  state.decryptAndHash(first.subarray(legacy ? KEY_BYTES : PAYLOAD_AT));
  return { state, peer, kemKey };
}

export async function answerRestoreNoise(
  holder: StaticKey,
  first: Uint8Array,
  challenge: Uint8Array,
): Promise<Ciphers & { readonly second: Uint8Array }> {
  if (challenge.byteLength !== RESTORE_CHALLENGE_BYTES) throw new Error("invalid restore challenge");
  const { state, peer, kemKey } = await readFirst(holder, first);
  const ephemeral: KeyPair = generateX25519();
  state.mixHash(ephemeral.publicKey);
  state.mixKey(x25519.getSharedSecret(ephemeral.secretKey, peer));
  const encapsulated = kemKey === undefined ? EMPTY : sendEncapsulation(state, kemKey);
  const second = concatBytes(ephemeral.publicKey, encapsulated, state.encryptAndHash(challenge));
  const [receive, send] = state.split();
  return { second, send, receive };
}
