import {
  base64urlDecode,
  base64urlEncode,
  generateEd25519,
  generateX25519,
  rawStaticKey,
  readSuiteRecord,
} from "@doriface/crypto";
import { PinnedRelay } from "@doriface/host/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { BrowserIdentity } from "../mesh/identity.ts";
import { joinMesh, openRosterSession } from "../mesh/join.ts";
import { MembershipStore } from "../mesh/membership.ts";
import { offerFrom, type PairingOffer } from "../pair/fragment.ts";
import { pairWithHost } from "../pair/handshake.ts";
import { openPushLink } from "../push/push-route.ts";
import { restoreOwner } from "../restore/transport.ts";
import { memoryStore } from "../storage/idb.ts";
import { openBrowserMcp } from "./browser-mcp.ts";
import type { RelayDeps } from "./relay-deps.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";

// Every entry that opens a session to a host goes through this browser's pins (contract v1.14 "Choosing a kind"): to a
// host pinned at seq 1 it offers a hybrid kind, and it keeps the seq 2 record the host's message 2 carries. An entry
// that offered X25519 or dropped the record fails here.
const PINS = "doriface.suite-pins";
const relay = new PinnedRelay();
const hostId = relay.host.hostId;
const items = new Map<string, string>();
const device = rawStaticKey(generateX25519());
const deps: RelayDeps = { loadDeviceKey: async () => device };
const signing = generateEd25519();
const identity = {
  device,
  card: { kind: "raw", publicKey: signing.publicKey, sign: async () => new Uint8Array(64) },
} satisfies BrowserIdentity;

const pinAt = (seq: number): void =>
  void items.set(PINS, JSON.stringify({ [hostId]: base64urlEncode(relay.record(seq)) }));

function keptSeq(): number | undefined {
  const kept = (JSON.parse(items.get(PINS) ?? "{}") as Record<string, string>)[hostId];
  if (kept === undefined) return undefined;
  const read = readSuiteRecord(base64urlDecode(kept), { hostId });
  return read.ok ? read.record.seq : undefined;
}

const relaySettings = () => ({
  ...DEFAULT_SETTINGS,
  mode: "relay" as const,
  relayUrl: relay.url,
  hostId,
  hostKey: relay.hostKey,
});

function offer(target: "device" | "mesh"): PairingOffer {
  const parsed = offerFrom(
    { hostId, noiseStaticPub: relay.host.noise.publicKey, signPub: relay.host.sign.publicKey },
    { mode: "link", linkSecret: PinnedRelay.LINK_SECRET },
    { relayUrl: relay.url, target },
  );
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.offer;
}

/** Runs an entry that keeps its session open past the handshake: the host ends it, and the entry's own error is moot. */
async function heldOpen(entry: () => Promise<unknown>): Promise<void> {
  const session = relay.nextSession();
  const running = entry().catch(() => undefined);
  (await session).close();
  await running;
}

beforeAll(() => {
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "localStorage");
  await relay.stop();
});
beforeEach(() => {
  items.clear();
  relay.dials.length = 0;
});

describe("every browser entry to a host dials what its pin calls for and keeps the record message 2 carries", () => {
  test("a first pairing offers the opt-in over X25519 and pins the record it gets back", async () => {
    await heldOpen(() => pairWithHost(offer("device"), "Safari", deps));
    expect(relay.dials).toEqual([{ suite: "x25519", stream: undefined, pairing: true }]);
    expect(keptSeq()).toBe(2);
  });

  test.each<[string, () => Promise<unknown>]>([
    ["pairing", () => heldOpen(() => pairWithHost(offer("device"), "Safari", deps))],
    [
      "mesh join",
      () =>
        heldOpen(() =>
          joinMesh(offer("mesh"), "Safari", {
            ...deps,
            loadSignKey: async () => generateEd25519(),
            membership: new MembershipStore(memoryStore()),
          }),
        ),
    ],
    [
      "push",
      async () =>
        (await openPushLink({ mode: "relay", relayUrl: relay.url, hostId, hostKey: relay.hostKey }, { deps })).close(),
    ],
    ["MCP", async () => (await openBrowserMcp(relaySettings(), new AbortController().signal, deps)).close()],
    ["restore", () => heldOpen(() => restoreOwner(relay.url, { hostId, hostKey: relay.hostKey }, identity, {}))],
    [
      "roster",
      async () => (await openRosterSession({ hostId, hostKey: relay.hostKey, relayUrl: relay.url }, identity)).close(),
    ],
  ])("%s, to a pinned host, is hybrid and keeps the newer record", async (_entry, run) => {
    pinAt(1);
    await run();
    expect(relay.dials.map((dial) => dial.suite)).toEqual(["hybrid"]);
    expect(keptSeq()).toBe(2);
  });
});
