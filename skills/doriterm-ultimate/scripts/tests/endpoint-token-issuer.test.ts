import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { UnsafeStateRootError } from "../endpoint/owned-paths.ts";
import { ISSUER, ISSUER_FILE, openIssuer } from "../endpoint/tokens/issuer.ts";
import { nodeJailFs } from "../endpoint/tokens/path-jail.ts";
import { tokenDecider } from "../endpoint/tokens/verify.ts";
import { CapabilityMintRequestError } from "../src/bunshin/capability-token-mint.ts";
import { parseCapabilityToken } from "../src/bunshin/capability-token.ts";
import { freshPaths } from "./support/endpoint-rig.ts";
import { scratchDir } from "./support/scratch.ts";

const NOW = 1_700_000_000_000;

const keyFile = (state: string): string => join(state, "endpoint", ISSUER_FILE);

describe("the machine's signing key", () => {
  test("created on first use as one 0600 file, and read back by the next opener", async () => {
    const { state } = freshPaths();
    const first = await openIssuer({ state, machineId: "m1" });
    expect(statSync(keyFile(state)).mode & 0o777).toBe(0o600);
    const second = await openIssuer({ state, machineId: "m1" });
    expect(second.publicKey).toBe(first.publicKey);
    expect(Buffer.from(first.publicKey, "base64").byteLength).toBe(32);
    const digest = createHash("sha256")
      .update(Buffer.from(first.publicKey, "base64"))
      .digest("hex");
    expect(first.keyId).toBe(digest.slice(0, 16));
    expect(first.accountId).toBe(first.keyId);
    expect(readdirSync(join(state, "endpoint"))).toEqual([ISSUER_FILE]);
  });

  test("a creator that loses the race reads the winner's key, and no temp file is left", async () => {
    const { state } = freshPaths();
    const winnerWrote = Promise.withResolvers<void>();
    const loserWrote = Promise.withResolvers<void>();
    const winnerOpened = Promise.withResolvers<void>();
    const winner = openIssuer({
      state,
      machineId: "m1",
      beforePublish: async () => {
        winnerWrote.resolve();
        await loserWrote.promise;
      },
    });
    const loser = openIssuer({
      state,
      machineId: "m1",
      beforePublish: async () => {
        loserWrote.resolve();
        await winnerOpened.promise;
      },
    });
    await winnerWrote.promise;
    const left = await winner;
    winnerOpened.resolve();
    const right = await loser;
    expect(right.publicKey).toBe(left.publicKey);
    expect((await openIssuer({ state, machineId: "m1" })).publicKey).toBe(left.publicKey);
    expect(readdirSync(join(state, "endpoint"))).toEqual([ISSUER_FILE]);
  });

  test("a state root that is not a herdr-bunshin folder is refused before anything is written", async () => {
    const state = scratchDir();
    const refused = await openIssuer({ state, machineId: "m1" }).then(
      () => false,
      (error: unknown) => error instanceof UnsafeStateRootError,
    );
    expect(refused).toBe(true);
    expect(readdirSync(state)).toEqual([]);
  });

  test("a key file that holds no key is an error, never silently replaced", async () => {
    const { state } = freshPaths();
    mkdirSync(join(state, "endpoint"), { recursive: true });
    writeFileSync(keyFile(state), '{"ver":1,"seed":"short"}');
    const said = await openIssuer({ state, machineId: "m1" }).then(
      () => "opened",
      (error: unknown) => (error instanceof Error ? error.message : "?"),
    );
    expect(said).toContain("does not hold an issuer key");
    expect(existsSync(keyFile(state))).toBe(true);
  });
});

describe("minting", () => {
  test("a minted token names this issuer, account and machine, and the verifier admits it", async () => {
    const { state } = freshPaths();
    const nonces = ["n-1", "n-2"];
    const issuer = await openIssuer({
      state,
      machineId: "m1",
      nonce: () => nonces.shift() ?? "n-x",
    });
    const minted = await issuer.mint(
      { machineId: "m1", allowedOps: ["fs.read"], pathJail: state },
      NOW,
    );
    const parsed = parseCapabilityToken(minted.token);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.token).toMatchObject({
      issuer: ISSUER,
      accountId: issuer.keyId,
      machineId: "m1",
      nonce: "n-1",
      expiry: minted.expiry,
    });
    const decide = tokenDecider({
      accountId: issuer.accountId,
      publicKey: issuer.publicKey,
      fs: nodeJailFs(),
      isRevoked: () => false,
    });
    const input = {
      op: "fs.read",
      args: { path: state },
      taskId: undefined,
      machineId: "m1",
      now: NOW,
    };
    expect(await decide({ ...input, token: minted.token })).toBe("allow");
    const other = await openIssuer({ state: freshPaths().state, machineId: "m1" });
    const foreign = await other.mint(
      { machineId: "m1", allowedOps: ["fs.read"], pathJail: state },
      NOW,
    );
    expect(await decide({ ...input, token: foreign.token })).toMatchObject({
      denied: "bad_signature",
    });
  });

  test("a bad mint input is refused with the hub's error", async () => {
    const issuer = await openIssuer({ state: freshPaths().state, machineId: "m1" });
    const refused = await issuer
      .mint({ machineId: "m1", allowedOps: [], pathJail: "rel" }, NOW)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(refused).toBeInstanceOf(CapabilityMintRequestError);
  });
});
