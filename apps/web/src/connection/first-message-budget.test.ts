import { base64urlEncode, generateEd25519, generateX25519, hostIdOf, rawStaticKey } from "@doriface/crypto";
import { afterEach, expect, jest, test } from "bun:test";
import { connect } from "./connect.ts";
import { FakeSocket } from "./fake-websocket.test-support.ts";
import { firstMessagesIn } from "./first-messages.ts";
import { DialBudget, RELAY_UPGRADES_PER_MINUTE } from "./relay-dial-budget.ts";
import { turns } from "./session-resume.test-support.ts";
import { DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import { SuitePins } from "./suite-pins.ts";
import { memoryStore } from "../storage/idb.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());

const STEP_MS = 50;
async function pass(ms: number): Promise<void> {
  await turns();
  if (ms <= 0) return undefined;
  jest.advanceTimersByTime(STEP_MS);
  return pass(ms - STEP_MS);
}

/** Three computers' stores on one budget: 55 s without a network, then it is back. */
async function outage(marked: boolean) {
  jest.useFakeTimers();
  const kept = new Map<string, string>();
  const firstMessages = firstMessagesIn({
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  });
  if (marked) firstMessages.learned(DEFAULT_RELAY_URL);
  let online = false;
  let sockets = 0;
  const dials = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
  const createSocket = (url: string, protocols?: readonly string[]): WebSocket => {
    sockets += 1;
    const ws = new FakeSocket(url, protocols);
    if (!online) queueMicrotask(() => ws.close(1006));
    return ws as unknown as WebSocket;
  };
  const stores = Array.from({ length: 3 }, () => {
    const device = rawStaticKey(generateX25519());
    const deps = {
      loadDeviceKey: () => Promise.resolve(device),
      pins: new SuitePins(memoryStore()),
      createSocket,
      dials,
      firstMessages,
    };
    return new ConnectionStore(
      {
        ...DEFAULT_SETTINGS,
        mode: "relay",
        relayUrl: DEFAULT_RELAY_URL,
        hostId: hostIdOf(generateEd25519().publicKey),
        hostKey: base64urlEncode(generateX25519().publicKey),
      },
      (target, signal, _, options) => connect(target, signal, deps, options),
      () => undefined,
    );
  });
  for (const store of stores) store.start();
  await pass(55_000);
  const offline = sockets;
  online = true;
  for (const store of stores) store.retryNow();
  await pass(0);
  const atOnce = sockets - offline;
  for (const store of stores) store.stop();
  return { offline, atOnce };
}

test("three computers without a network cost no more sockets for first messages, and all three dial at once when it is back", async () => {
  const before = await outage(false);
  expect(before.atOnce).toBe(3);
  expect(await outage(true)).toEqual(before);
});
