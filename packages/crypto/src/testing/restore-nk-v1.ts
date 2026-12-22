import { x25519 } from "@noble/curves/ed25519.js";
import { concatBytes, utf8 } from "../encoding.ts";
import { generateX25519 } from "../identity.ts";
import { SymmetricState } from "../noise/symmetric-state.ts";

/** The restore client of a build from before #3404 (Noise NK, X25519 alone), for tests that a holder still answers it. */
export function openRestoreNoiseV1(holderKey: Uint8Array) {
  const ephemeral = generateX25519();
  const state = new SymmetricState("Noise_NK_25519_ChaChaPoly_BLAKE2s");
  state.mixHash(utf8("doriterm restore v1"));
  state.mixHash(holderKey);
  state.mixHash(ephemeral.publicKey);
  state.mixKey(x25519.getSharedSecret(ephemeral.secretKey, holderKey));
  return {
    first: concatBytes(ephemeral.publicKey, state.encryptAndHash(new Uint8Array(0))),
    finish(second: Uint8Array) {
      const peer = second.subarray(0, 32);
      state.mixHash(peer);
      state.mixKey(x25519.getSharedSecret(ephemeral.secretKey, peer));
      const challenge = state.decryptAndHash(second.subarray(32));
      const [send, receive] = state.split();
      return { challenge, send, receive };
    },
  };
}
