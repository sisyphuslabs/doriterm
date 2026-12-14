import { createHash } from "node:crypto";

// The same Ed25519 seed handling as bunshin's hub signer (hub-core mesh/signing-key.ts at ef8b2205):
// a 32-byte seed behind a fixed PKCS8 prefix, the public key as the raw 32 bytes in base64.
const PKCS8_SEED_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
export const SEED_BYTES = 32;
const SIGNATURE_BYTES = 64;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type Signer = {
  readonly publicKey: string;
  /** The first 16 hex digits of SHA-256 over the raw public key. */
  readonly keyId: string;
  readonly sign: (message: string) => Promise<string>;
};

export const keyIdOf = (publicKey: string): string =>
  createHash("sha256").update(Buffer.from(publicKey, "base64")).digest("hex").slice(0, 16);

const bytesOf = (content: Uint8Array | string): Uint8Array<ArrayBuffer> => {
  const source = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  const copy = new Uint8Array(source.byteLength);
  copy.set(source);
  return copy;
};

export const signerFromSeed = async (seed: Uint8Array): Promise<Signer> => {
  if (seed.byteLength !== SEED_BYTES) throw new Error(`an Ed25519 seed is ${SEED_BYTES} bytes`);
  const pkcs8 = bytesOf(Buffer.concat([PKCS8_SEED_PREFIX, seed]));
  const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, [
    "sign",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", privateKey);
  if (typeof jwk.x !== "string") throw new Error("the seed did not derive an Ed25519 public key");
  const publicKey = Buffer.from(jwk.x, "base64url").toString("base64");
  return {
    publicKey,
    keyId: keyIdOf(publicKey),
    sign: async (message) =>
      Buffer.from(await crypto.subtle.sign("Ed25519", privateKey, bytesOf(message))).toString(
        "base64",
      ),
  };
};

/** Standard base64 only, as the executor's decoder takes it; anything else is no signature. */
const strictBase64 = (encoded: string): Uint8Array<ArrayBuffer> | undefined => {
  if (!BASE64.test(encoded) || encoded.length % 4 !== 0) return undefined;
  const decoded = Buffer.from(encoded, "base64");
  return decoded.toString("base64") === encoded ? bytesOf(decoded) : undefined;
};

export type SignatureCheck = (message: string, signature: string) => Promise<boolean>;

export const signatureCheck = (publicKey: string): SignatureCheck => {
  const raw = strictBase64(publicKey);
  if (raw?.byteLength !== SEED_BYTES) throw new Error("capability token public key is malformed");
  const key = crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
  return async (message, signature) => {
    const bytes = strictBase64(signature);
    if (bytes?.byteLength !== SIGNATURE_BYTES) return false;
    return crypto.subtle.verify("Ed25519", await key, bytes, bytesOf(message));
  };
};
