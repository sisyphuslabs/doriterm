import { x25519 } from "@noble/curves/ed25519.js";
import type { KeyPair } from "./identity.ts";

/**
 * The local Noise static key as the handshake uses it: the public half and a Diffie-Hellman with a peer key. The
 * private half may live outside JavaScript (a non-extractable WebCrypto key), so the DH is async.
 */
export interface StaticKey {
  readonly publicKey: Uint8Array;
  dh(remotePublic: Uint8Array): Promise<Uint8Array>;
}

/** A static key held as raw bytes (the host), using @noble's X25519; low-order peer keys are rejected. */
export const rawStaticKey = (pair: KeyPair): StaticKey => ({
  publicKey: pair.publicKey,
  dh: async (remotePublic) => x25519.getSharedSecret(pair.secretKey, remotePublic),
});

const X25519 = { name: "X25519" } as const;

/** A static key over a WebCrypto X25519 private key, which may be non-extractable. */
export function webCryptoStaticKey(privateKey: CryptoKey, publicKey: Uint8Array): StaticKey {
  return {
    publicKey,
    async dh(remotePublic) {
      const peer = await crypto.subtle.importKey("raw", Uint8Array.from(remotePublic), X25519, true, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: peer }, privateKey, 256));
      if (shared.every((byte) => byte === 0)) throw new Error("X25519 produced an all-zero shared secret");
      return shared;
    },
  };
}
