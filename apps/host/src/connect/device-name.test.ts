import { buildPairingDeepLink, createPairingOffer, generateHostIdentity, generateX25519 } from "@doriface/crypto";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deviceNameOf } from "../commands/connect.ts";
import { dial } from "./dial.ts";
import { parseTarget } from "./target.ts";

const MAC = "sat12-bq144-1111aaaa-2222-3333-4444-555566667777-ABCDEF012345.local";
let stateDir: string;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-device-name-"));
});

afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

/** Pairs as `deviceName` until the relay is dialed, which is where this ends. */
async function pairAs(deviceName: string, code?: string): Promise<string> {
  const identity = generateHostIdentity();
  const link = buildPairingDeepLink({
    hostId: identity.hostId,
    noiseStaticPub: identity.noise.publicKey,
    signPub: identity.sign.publicKey,
    linkSecret: createPairingOffer().linkSecret,
    relayUrl: "wss://relay.example",
  });
  const paired = dial(code === undefined ? parseTarget(link) : { kind: "code", code }, {
    stateDir,
    device: generateX25519(),
    relayUrl: undefined,
    defaultRelayUrl: "wss://relay.example",
    deviceName,
    log: () => undefined,
    createSocket: () => {
      throw new Error("dialed");
    },
  });
  return paired.then(
    () => "paired",
    (error: unknown) => String(error),
  );
}

test("a machine whose hostname is longer than a device name pairs under the start of it", async () => {
  expect(MAC.length).toBeGreaterThan(64);
  expect(deviceNameOf(undefined, MAC)).toBe(MAC.slice(0, 64));
  expect(await pairAs(deviceNameOf(undefined, MAC))).toContain("dialed");
  expect(deviceNameOf(undefined, "build-box")).toBe("build-box");
});

test("a long hostname is cut between characters, never through one", async () => {
  const name = deviceNameOf(undefined, `${"a".repeat(63)}\u{1F5A5}.local`);
  expect(name).toBe("a".repeat(63));
  expect(await pairAs(name)).toContain("dialed");
});

test("a --name no host accepts is refused in its own words, before anything is dialed", async () => {
  expect(await pairAs(deviceNameOf("a".repeat(65)))).toContain("a device name is 1-64 characters");
});

test("with a typed code such a --name is refused before the relay is asked for the code", async () => {
  expect(await pairAs("a".repeat(65), "ABC-DEF-GHJ")).toContain("a device name is 1-64 characters");
});
