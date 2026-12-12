import { rawOf, text } from "./json.ts";

const PKCS8 = {
  X25519: "302e020100300506032b656e04220420",
  Ed25519: "302e020100300506032b657004220420",
} as const;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

export const publicKey = async (curve: keyof typeof PKCS8, secret: string): Promise<Uint8Array> => {
  const der = Buffer.concat([Buffer.from(PKCS8[curve], "hex"), Buffer.from(secret, "base64url")]);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: curve },
    true,
    curve === "X25519" ? ["deriveBits"] : ["sign"],
  );
  return new Uint8Array(
    Buffer.from(text(rawOf(await crypto.subtle.exportKey("jwk", key)), "x") ?? "", "base64url"),
  );
};

const sha256 = (bytes: Uint8Array): Uint8Array =>
  new Bun.CryptoHasher("sha256").update(bytes).digest();

export const fingerprintOf = (noisePub: Uint8Array): string =>
  Buffer.from(sha256(noisePub).subarray(0, 20))
    .toString("hex")
    .toUpperCase()
    .match(/.{4}/g)
    ?.join(" ") ?? "";

export const hostIdOf = (signPub: Uint8Array): string => {
  let bits = "";
  for (const byte of sha256(signPub).subarray(0, 16)) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((chunk) => BASE32[Number.parseInt(chunk.padEnd(5, "0"), 2)])
    .join("");
};

export const relayWebSocketUrl = (relay: string): string => {
  const url = new URL(relay);
  const scheme = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
  return `${scheme}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
};
