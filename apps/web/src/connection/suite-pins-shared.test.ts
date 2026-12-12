import { generateX25519, rawStaticKey, readSuiteRecord } from "@doriface/crypto";
import { PinnedRelay } from "@doriface/host/testing";
import { afterAll, expect, test } from "bun:test";
import { openPushLink } from "../push/push-route.ts";
import { deviceStore } from "../storage/idb.ts";
import { BROWSER_DEPS, relayDepsFor } from "./relay-deps.ts";

// The page and its service worker are two realms that share one thing: the device store (IndexedDB). Each builds its
// own deps with relayDepsFor(deviceStore) (sw.ts reaches it through openPushLink's default), so a pin the page keeps
// is one the worker's push dial reads, and a record the worker's dial refreshes is one the page reads back.
const relay = new PinnedRelay();
const hostId = relay.host.hostId;
const device = rawStaticKey(generateX25519());

afterAll(() => relay.stop());

test("a pin the page keeps is the one the service worker's push dial reads, and the worker's refresh reaches the page", async () => {
  const items = new Map<string, unknown>();
  const { get, put } = deviceStore;
  deviceStore.get = async (key) => items.get(key);
  deviceStore.put = async (key, value) => void items.set(key, value);
  try {
    await BROWSER_DEPS.pins.remember(hostId, relay.record(1));
    expect([...items.keys()]).toEqual([`suite-pin:${hostId}`]);
    // The worker's realm: deps of its own over the same device store.
    const worker = relayDepsFor(deviceStore);
    const route = { mode: "relay" as const, relayUrl: relay.url, hostId, hostKey: relay.hostKey };
    (await openPushLink(route, { deps: { ...worker, loadDeviceKey: async () => device } })).close();
    expect(relay.dials.map((dial) => dial.suite)).toEqual(["hybrid"]);
    const kept = await BROWSER_DEPS.pins.get(hostId);
    const read = kept === undefined ? undefined : readSuiteRecord(kept, { hostId });
    expect(read?.ok === true ? read.record.seq : undefined).toBe(2);
  } finally {
    deviceStore.get = get;
    deviceStore.put = put;
  }
});
