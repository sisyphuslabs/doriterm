import { generateEd25519, generateX25519, rawStaticKey, readSuiteRecord } from "@doriface/crypto";
import { PinnedRelay } from "@doriface/host/testing";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { BrowserIdentity } from "../mesh/identity.ts";
import { joinMesh, openRosterSession } from "../mesh/join.ts";
import { MembershipStore } from "../mesh/membership.ts";
import { offerFrom, type PairingOffer } from "../pair/fragment.ts";
import { pairWithHost } from "../pair/handshake.ts";
import { openPushLink } from "../push/push-route.ts";
import { restoreOwner } from "../restore/transport.ts";
import { type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { openBrowserMcp } from "./browser-mcp.ts";
import type { RelayDeps } from "./relay-deps.ts";
import { SuitePins } from "./suite-pins.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";

// Every entry that opens a session to a host goes through this browser's pins (contract v1.14 "Choosing a kind"): to a
// host pinned at seq 1 it offers a hybrid kind, and it keeps the seq 2 record the host's message 2 carries. An entry
// that offered X25519 or dropped the record fails here. The pins live in the device store (IndexedDB) the page and its
// service worker share; this file runs, as a service worker does, with no localStorage at all.
const relay = new PinnedRelay();
const hostId = relay.host.hostId;
const device = rawStaticKey(generateX25519());
let deps: RelayDeps;
const refused: KeyValueStore = {
  get: () => Promise.reject(new DOMException("IndexedDB is not available", "SecurityError")),
  put: () => Promise.reject(new DOMException("IndexedDB is not available", "SecurityError")),
};
/** These deps with a pin store that refuses, as a blocked or missing IndexedDB does. */
const closed = (): RelayDeps => ({ ...deps, pins: new SuitePins(refused) });
const pushRoute = () => ({ mode: "relay" as const, relayUrl: relay.url, hostId, hostKey: relay.hostKey });
const signing = generateEd25519();
const identity = {
  device,
  card: { kind: "raw", publicKey: signing.publicKey, sign: async () => new Uint8Array(64) },
} satisfies BrowserIdentity;

const pinAt = (seq: number): Promise<void> => deps.pins.remember(hostId, relay.record(seq));

async function keptSeq(): Promise<number | undefined> {
  const kept = await deps.pins.get(hostId);
  if (kept === undefined) return undefined;
  const read = readSuiteRecord(kept, { hostId });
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

afterAll(async () => {
  await relay.stop();
});
beforeEach(() => {
  deps = { loadDeviceKey: async () => device, pins: new SuitePins(memoryStore()) };
  relay.dials.length = 0;
});

describe("every browser entry to a host dials what its pin calls for and keeps the record message 2 carries", () => {
  test("a first pairing offers the opt-in over X25519 and pins the record it gets back", async () => {
    await heldOpen(() => pairWithHost(offer("device"), "Safari", deps));
    expect(relay.dials).toEqual([{ suite: "x25519", stream: undefined, pairing: true }]);
    expect(await keptSeq()).toBe(2);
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
    ["push", async () => (await openPushLink(pushRoute(), { deps })).close()],
    ["MCP", async () => (await openBrowserMcp(relaySettings(), new AbortController().signal, deps)).close()],
    [
      "restore",
      () => heldOpen(() => restoreOwner(relay.url, { hostId, hostKey: relay.hostKey }, identity, {}, deps.pins)),
    ],
    [
      "roster",
      async () =>
        (await openRosterSession({ hostId, hostKey: relay.hostKey, relayUrl: relay.url }, identity, deps.pins)).close(),
    ],
  ])("%s, to a pinned host, is hybrid and keeps the newer record", async (_entry, run) => {
    await pinAt(1);
    await run();
    expect(relay.dials.map((dial) => dial.suite)).toEqual(["hybrid"]);
    expect(await keptSeq()).toBe(2);
  });
});

describe("every entry fails closed when its pin store is missing or refused: it rejects, and the host sees no hello", () => {
  test.each<[string, () => Promise<unknown>]>([
    ["pairing", () => pairWithHost(offer("device"), "Safari", closed())],
    [
      "mesh join",
      () =>
        joinMesh(offer("mesh"), "Safari", {
          ...closed(),
          loadSignKey: async () => generateEd25519(),
          membership: new MembershipStore(memoryStore()),
        }),
    ],
    ["push", () => openPushLink(pushRoute(), { deps: closed() })],
    ["MCP", () => openBrowserMcp(relaySettings(), new AbortController().signal, closed())],
    ["restore", () => restoreOwner(relay.url, { hostId, hostKey: relay.hostKey }, identity, {}, closed().pins)],
    [
      "roster",
      () => openRosterSession({ hostId, hostKey: relay.hostKey, relayUrl: relay.url }, identity, closed().pins),
    ],
  ])("%s, with its pin store refused", async (_entry, run) => {
    await expect(run()).rejects.toThrow();
    expect(relay.dials).toEqual([]);
  });
});

describe("the push stream, as the service worker opens it (sw.ts)", () => {
  test("with no localStorage, a pinned host is dialed hybrid and the newer record is kept", async () => {
    expect(Reflect.has(globalThis, "localStorage")).toBe(false);
    await pinAt(1);
    (await openPushLink(pushRoute(), { deps })).close();
    expect(relay.dials.map((dial) => dial.suite)).toEqual(["hybrid"]);
    expect(await keptSeq()).toBe(2);
  });

  test("with the pin store missing or refused, the push stream fails and the host is never offered a kind", async () => {
    const pins = new SuitePins(refused);
    await expect(openPushLink(pushRoute(), { deps: { ...deps, pins } })).rejects.toThrow("IndexedDB is not available");
    expect(relay.dials).toEqual([]);
  });
});
