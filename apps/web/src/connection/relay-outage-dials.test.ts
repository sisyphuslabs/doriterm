import { base64urlEncode, CloseCode, generateEd25519, generateX25519, hostIdOf, rawStaticKey } from "@doriface/crypto";
import { afterEach, describe, expect, jest, test } from "bun:test";
import { connect } from "./connect.ts";
import { FakeSocket } from "./fake-websocket.test-support.ts";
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

/**
 * A page with `count` computers on one relay, the last one in view. Until `back()` no dial opens; with `refusal` each
 * opens and is closed with that code.
 */
function page(count: number, refusal?: number) {
  jest.useFakeTimers();
  let online = false;
  const dials: { readonly at: number; readonly computer: number }[] = [];
  const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
  const stores = Array.from({ length: count }, (_, computer) => {
    const device = rawStaticKey(generateX25519());
    const deps = {
      loadDeviceKey: () => Promise.resolve(device),
      pins: new SuitePins(memoryStore()),
      dials: budget,
      createSocket: (url: string): WebSocket => {
        dials.push({ at: Date.now(), computer });
        const ws = new FakeSocket(url);
        queueMicrotask(() => {
          if (!online && refusal === undefined) return ws.close(1006);
          ws.open();
          if (!online) ws.close(refusal);
        });
        return ws as unknown as WebSocket;
      },
    };
    const settings = {
      ...DEFAULT_SETTINGS,
      mode: "relay" as const,
      relayUrl: DEFAULT_RELAY_URL,
      hostId: hostIdOf(generateEd25519().publicKey),
      hostKey: base64urlEncode(generateX25519().publicKey),
    };
    const store = new ConnectionStore(
      settings,
      (target, signal, _deps, options) => connect(target, signal, deps, options),
      () => undefined,
    );
    store.setSelected(computer === count - 1);
    return store;
  });
  const show = (shown: number): void => {
    stores.forEach((store, computer) => store.setSelected(computer === shown));
    if (stores[shown]?.state.phase === "failed") stores[shown].retryNow();
  };
  return {
    start: () => stores.forEach((store) => store.start()),
    stop: () => stores.forEach((store) => store.stop()),
    show,
    dials,
    /** The network is there again and the page is told; the ms after which each computer dialed. */
    back: async (): Promise<readonly number[]> => {
      online = true;
      const from = Date.now();
      const before = dials.length;
      for (const store of stores) store.retryNow();
      await pass(20_000);
      return stores.map((_, computer) => {
        const first = dials.slice(before).find((dial) => dial.computer === computer);
        return first === undefined ? Number.POSITIVE_INFINITY : first.at - from;
      });
    },
  };
}

const mostInAMinute = (dials: readonly { readonly at: number }[]): number =>
  Math.max(...dials.map(({ at }) => dials.filter((dial) => dial.at >= at && dial.at < at + 60_000).length));

describe("several computers after an outage in which no dial reached the relay (#5381)", () => {
  test.each([
    [4, 10_000],
    [4, 55_000],
    [4, 300_000],
    [6, 10_000],
    [6, 55_000],
    [6, 300_000],
  ])("%i computers, away %i ms: the one in view dials at once, the others within 5 s", async (count, away) => {
    const rig = page(count);
    rig.start();
    await pass(away);
    const waited = await rig.back();
    rig.stop();
    expect(waited.at(-1)).toBeLessThanOrEqual(STEP_MS);
    expect(Math.max(...waited)).toBeLessThanOrEqual(5_000);
    expect(mostInAMinute(rig.dials)).toBeLessThanOrEqual(RELAY_UPGRADES_PER_MINUTE);
  });

  test.each([10_000, 55_000])(
    "six computers, away %i ms: a computer that came into view meanwhile dials at once",
    async (away) => {
      const rig = page(6);
      rig.start();
      await pass(away * 0.4);
      rig.show(0);
      await pass(away * 0.3);
      rig.show(1);
      await pass(away * 0.3);
      const waited = await rig.back();
      rig.stop();
      expect(waited[1]).toBeLessThanOrEqual(STEP_MS);
      expect(mostInAMinute(rig.dials)).toBeLessThanOrEqual(RELAY_UPGRADES_PER_MINUTE);
    },
  );

  test("a relay that answers with a refusal was reached: no computer waits for another", async () => {
    const rig = page(3, CloseCode.HostOffline);
    rig.start();
    await pass(4_000);
    rig.stop();
    const perComputer = [0, 1, 2].map((id) => rig.dials.filter(({ computer }) => computer === id).length);
    expect(Math.min(...perComputer)).toBeGreaterThan(0);
    expect(perComputer[0]).toBe(perComputer[1]);
  });
});
