import { describe, expect, test } from "bun:test";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { meshApi } from "../src/mesh.ts";
import { scratchDir } from "./support/scratch.ts";

const LINK =
  "doriface://pair#h=abc&k=" +
  "a".repeat(43) +
  "&s=" +
  "b".repeat(43) +
  "&p=secret&r=wss%3A%2F%2Frelay.example&m=1";
const control =
  (requests: Raw[]): Control =>
  async (request) => {
    requests.push(request);
    if (request["op"] === "mesh-pair")
      return {
        linkSecret: "a".repeat(43),
        expiresAt: Date.now() + Number(request["ttlMs"] ?? 600_000),
      };
    return { meshId: "mesh", hostId: "host" };
  };
const keyPair = (value: CryptoKey | CryptoKeyPair): CryptoKeyPair => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("privateKey" in value) ||
    !("publicKey" in value)
  )
    throw new Error("expected a key pair");
  return value;
};

describe("an invite without a path", () => {
  test("writes the link to a private file in the state dir and returns the path, never the link", async () => {
    const requests: Raw[] = [];
    const state = scratchDir();
    const noise = keyPair(
      await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]),
    );
    const sign = keyPair(
      await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]),
    );
    const raw = async (key: CryptoKey) =>
      Buffer.from(await crypto.subtle.exportKey("pkcs8", key))
        .subarray(-32)
        .toString("base64url");
    writeFileSync(
      join(state, "host-keys.json"),
      JSON.stringify({
        noiseSecret: await raw(noise.privateKey),
        signSecret: await raw(sign.privateKey),
      }),
    );
    const invite = await meshApi(control(requests), () => state).invite();
    expect(Object.keys(invite).toSorted()).toEqual(["expires", "file", "fingerprint"]);
    expect(JSON.stringify(invite)).not.toContain("a".repeat(43));
    expect(dirname(invite.file)).toBe(realpathSync(state));
    expect(statSync(invite.file).mode & 0o777).toBe(0o600);
    expect(readFileSync(invite.file, "utf8")).toStartWith("doriface://pair#");
    // The host learns the file, so it can delete it once the invite is used or expires.
    expect(requests).toEqual([{ op: "mesh-pair", auto: true, file: invite.file }]);
  });

  test("invite options reach the host offer and shorten its expiry", async () => {
    const requests: Raw[] = [];
    const state = scratchDir();
    const noise = keyPair(
      await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]),
    );
    const sign = keyPair(
      await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]),
    );
    const raw = async (key: CryptoKey) =>
      Buffer.from(await crypto.subtle.exportKey("pkcs8", key))
        .subarray(-32)
        .toString("base64url");
    writeFileSync(
      join(state, "host-keys.json"),
      JSON.stringify({
        noiseSecret: await raw(noise.privateKey),
        signSecret: await raw(sign.privateKey),
      }),
    );
    const invite = await meshApi(control(requests), () => state).invite({
      ttl: 30_000,
      scope: "browser",
    });
    expect(Date.parse(invite.expires) - Date.now()).toBeLessThanOrEqual(30_000);
    expect(requests).toEqual([
      { op: "mesh-pair", auto: true, ttlMs: 30_000, scope: "browser", file: invite.file },
    ]);
  });

  test("SDK join accepts the token directly and never writes the token to disk", async () => {
    const requests: Raw[] = [];
    const joined = await meshApi(control(requests), () => "/state").join(LINK);
    expect(joined).toEqual({ meshId: "mesh", hostId: "host" });
    expect(requests.at(-1)).toMatchObject({ op: "mesh-join", target: LINK, yes: true });
  });
});
