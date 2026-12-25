import {
  buildPairingDeepLink,
  createPairingOffer,
  generateHostIdentity,
  generateX25519,
  rawStaticKey,
  secureLink,
} from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deviceNameOf } from "../commands/connect.ts";
import { dial, refusal } from "./dial.ts";
import { parseTarget } from "./target.ts";

const MAC = "sat12-bq144-1111aaaa-2222-3333-4444-555566667777-ABCDEF012345.local";
let stateDir: string;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-device-name-"));
});

afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

/** Pairs as `deviceName` until the relay is dialed, which is where this ends. */
async function pairAs(deviceName: string): Promise<string> {
  const identity = generateHostIdentity();
  const link = buildPairingDeepLink({
    hostId: identity.hostId,
    noiseStaticPub: identity.noise.publicKey,
    signPub: identity.sign.publicKey,
    linkSecret: createPairingOffer().linkSecret,
    relayUrl: "wss://relay.example",
  });
  const paired = dial(parseTarget(link), {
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
  expect(await pairAs(deviceNameOf(undefined, MAC))).toContain("dialed");
  expect(deviceNameOf(undefined, "build-box")).toBe("build-box");
});

test("a --name no host accepts is refused in its own words, before anything is dialed", async () => {
  expect(await pairAs(deviceNameOf("a".repeat(65)))).toContain("a device name is 1-64 characters");
});

test("a handshake a payload ended says what is wrong with it; one a key ended still names the key", async () => {
  const { hostId, noise } = generateHostIdentity();
  const [near, far] = memoryLinkPair(true);
  const opened = secureLink(near, {
    role: "initiator",
    hostId,
    staticKey: rawStaticKey(generateX25519()),
    remoteStatic: noise.publicKey,
    pairing: { mode: "link", linkSecret: createPairingOffer().linkSecret, name: "a".repeat(65) },
  });
  const failed = await opened.catch((error: unknown) => error);
  far.close();
  expect(refusal(hostId, failed)).toMatchObject({
    code: 4400,
    message: `the handshake with host ${hostId} failed: a device name is 1-64 characters (4400)`,
  });
  const wrongKey = Object.assign(new Error("relay socket closed with 4400"), { code: 4400 });
  expect(refusal(hostId, wrongKey).message).toContain("its key may not match");
});
