import { base64urlEncode, generateX25519, readSuiteRecord } from "@doriface/crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writePrivateJson } from "../state/files.ts";
import { KnownHosts } from "../state/known-hosts.ts";
import { SuitePins } from "../state/suite-pins.ts";
import { PinnedRelay } from "../testing/pinned-relay.ts";
import { dial, type DialOptions } from "./dial.ts";

// `doriface-host connect` reaches a host through this machine's pins (contract v1.14 "Choosing a kind"): to a host
// pinned at seq 1 its terminal dial and its pairing offer a hybrid kind, and keep the seq 2 record message 2 carries.
const relay = new PinnedRelay();
const hostId = relay.host.hostId;
let stateDir: string;

const options = (): DialOptions => ({
  stateDir,
  device: generateX25519(),
  relayUrl: relay.url,
  defaultRelayUrl: relay.url,
  deviceName: "build-box",
  log: () => undefined,
});

const pinAt = (seq: number): void =>
  writePrivateJson(join(stateDir, "suite-pins.json"), {
    version: 1,
    pins: { [hostId]: base64urlEncode(relay.record(seq)) },
  });

function keptSeq(): number | undefined {
  const kept = new SuitePins(stateDir).get(hostId);
  if (kept === undefined) return undefined;
  const read = readSuiteRecord(kept, { hostId });
  return read.ok ? read.record.seq : undefined;
}

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-pin-wiring-"));
  relay.dials.length = 0;
});
afterEach(() => rmSync(stateDir, { recursive: true, force: true }));
afterAll(() => relay.stop());

describe("doriface-host connect dials what its pin calls for and keeps the record message 2 carries", () => {
  test("the terminal dial to a pinned host is hybrid and keeps the newer record", async () => {
    new KnownHosts(stateDir).add({ hostId, hostKey: relay.host.noise.publicKey, relayUrl: relay.url });
    pinAt(1);
    const dialed = await dial({ kind: "host", hostId }, options());
    dialed.secure.close();
    expect(relay.dials).toEqual([{ suite: "hybrid", stream: undefined, pairing: false }]);
    expect(keptSeq()).toBe(2);
  });

  test("pairing with a pinned host is hybrid and keeps the newer record", async () => {
    pinAt(1);
    const link = {
      hostId,
      noiseStaticPub: relay.host.noise.publicKey,
      signPub: relay.host.sign.publicKey,
      linkSecret: PinnedRelay.LINK_SECRET,
      relayUrl: relay.url,
    };
    const session = relay.nextSession();
    const pairing = dial({ kind: "link", link }, options()).catch(() => undefined);
    // The host ends the pairing session before answering hello: the pin is kept as the handshake completes.
    (await session).close();
    await pairing;
    expect(relay.dials).toEqual([{ suite: "hybrid", stream: undefined, pairing: true }]);
    expect(keptSeq()).toBe(2);
  });
});
