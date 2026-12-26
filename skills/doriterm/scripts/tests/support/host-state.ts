import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "./scratch.ts";

const lastBytes = async (key: CryptoKey): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.exportKey("pkcs8", key)).subarray(-32);

const pairOf = (generated: CryptoKey | CryptoKeyPair): CryptoKeyPair => {
  if ("privateKey" in generated) return generated;
  throw new Error("expected a key pair");
};

/** A host state dir with fresh keys, and their public halves. */
export const hostState = async () => {
  const dir = scratchDir();
  const noise = pairOf(await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]));
  const sign = pairOf(
    await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]),
  );
  const pub = async (key: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey("raw", key));
  writeFileSync(
    join(dir, "host-keys.json"),
    JSON.stringify({
      noiseSecret: Buffer.from(await lastBytes(noise.privateKey)).toString("base64url"),
      signSecret: Buffer.from(await lastBytes(sign.privateKey)).toString("base64url"),
    }),
  );
  return { dir, noisePub: await pub(noise.publicKey), signPub: await pub(sign.publicKey) };
};
