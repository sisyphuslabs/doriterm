import { base64urlEncode, generateX25519, rawStaticKey, relayOriginOf, secureLink } from "@doriface/crypto";
import { type MeshRelayUsage, parseRelayUsageDoc, RELAY_USAGE_DOC } from "@doriface/protocol";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "../auth.ts";
import { pairCommand } from "../commands/pair.ts";
import { relayCommand } from "../commands/relay.ts";
import { type Host, startHost } from "../host.ts";
import { DeviceStore } from "../state/devices.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { ByteReader } from "../testing/byte-reader.ts";
import { FakeRelay } from "../testing/fake-relay.ts";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "../testing/hc-session.ts";

const SESSION = 41;
const PROOF_BYTES = 64 * 1024;
const phone = generateX25519();
const phoneKey = base64urlEncode(phone.publicKey);
let stateDir: string;
let relay: FakeRelay;
let session: HcSession;
let host: Host;

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-relay-usage-"));
  new DeviceStore(stateDir).add(phone.publicKey, "my phone");
  relay = new FakeRelay();
  session = createHcSession("relay-usage");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    relay: { url: relay.url },
    log: () => {},
  });
  await relay.answers.next();
}, 30_000);

afterEach(async () => {
  await host.stop();
  await relay.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

/** Everything the host sent on its uplink before this has reached the relay: the uplink is one ordered socket. */
async function uplinkDrained(): Promise<void> {
  await pairCommand(["--no-qr", "--web-origin", "https://web.example", "--state-dir", stateDir], () => {});
  await relay.pairSlots.next();
}

async function usageNow(): Promise<MeshRelayUsage> {
  let text = "";
  expect(await relayCommand(["usage", "--json", "--state-dir", stateDir], (chunk) => (text += chunk))).toBe(0);
  return JSON.parse(text);
}

describe("the bytes this host passes through the relay", () => {
  test("equal, byte for byte and each way, the DATA payload the relay forwarded on the session", async () => {
    const identity = loadHostIdentity(stateDir);
    const link = await secureLink(relay.open(SESSION), {
      role: "initiator",
      hostId: identity.hostId,
      staticKey: rawStaticKey(phone),
      remoteStatic: identity.noise.publicKey,
    });
    const bytes = new ByteReader();
    link.onData((chunk) => bytes.push(chunk));
    link.send(HELLO);
    await bytes.line();
    const value = "x".repeat(PROOF_BYTES);
    link.send(rpcFrame(1, "doc.set", { name: "relay-usage-proof", value, version: 0 }));
    await bytes.frame();
    link.send(rpcFrame(2, "doc.get", { name: "relay-usage-proof" }));
    expect((await bytes.frame()).byteLength).toBeGreaterThan(PROOF_BYTES);

    const usage = await usageNow();
    await uplinkDrained();
    const forwarded = relay.forwarded.of(SESSION);
    const row = usage.recent.find((entry) => entry.peer === phoneKey);
    expect(row).toEqual({
      peer: phoneKey,
      name: "my phone",
      kind: "hc",
      relay: relayOriginOf(relay.url),
      received: forwarded.toHost,
      sent: forwarded.fromHost,
    });
    expect(forwarded.toHost).toBeGreaterThan(PROOF_BYTES);
    expect(forwarded.fromHost).toBeGreaterThan(PROOF_BYTES);
    link.close();
  });

  test("reach a host in no mesh through its own document on the core, as the app reads it", async () => {
    const identity = loadHostIdentity(stateDir);
    const link = await secureLink(relay.open(SESSION + 1), {
      role: "initiator",
      hostId: identity.hostId,
      staticKey: rawStaticKey(phone),
      remoteStatic: identity.noise.publicKey,
    });
    const bytes = new ByteReader();
    link.onData((chunk) => bytes.push(chunk));
    link.send(HELLO);
    await bytes.line();
    await host.meshStatusSettled();
    link.send(rpcFrame(1, "doc.get", { name: RELAY_USAGE_DOC }));
    const reply = JSON.parse(new TextDecoder().decode((await bytes.frame()).subarray(9)));
    const doc = parseRelayUsageDoc(reply.result.value);
    expect(doc?.self).toBe(identity.hostId);
    expect(doc?.usage?.recent.find((entry) => entry.peer === phoneKey)).toMatchObject({ name: "my phone", kind: "hc" });
    link.close();
  });
});
