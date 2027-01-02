import type { HcConnection } from "@doriface/client";
import { RelayCloseError } from "@doriface/relay-client";
import { afterEach, describe, expect, jest, test } from "bun:test";
import type { OpenConnection, OpenOptions } from "./open-connection.ts";
import { SERVING_PROOF_MS } from "./redial-streak.ts";
import { turns } from "./session-resume.test-support.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import { silentFrames } from "./silent-frames.test-support.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
const { HOST_OFFLINE_BACKOFF_MS } = await import("./reconnect-delay.ts");
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());

const RELAY: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId: "a".repeat(26),
  hostKey: "k".repeat(43),
};

/** The relay's answer for a host that holds its uplink but sends nothing for a session: its pending timeout's close. */
const PENDING_TIMEOUT_MS = 10_000;
const hostSilent = (): RelayCloseError => new RelayCloseError(4408, "no host data in time");

/** A session that opens and is then closed by whoever holds `close`. */
function openSession(): { readonly connection: HcConnection; readonly close: (error?: Error) => void } {
  const closes: ((error?: Error) => void)[] = [];
  const connection = {
    ...silentFrames,
    hello: { core: { id: "c0re", name: "studio" } },
    onClose: (listener: (error?: Error) => void) => (closes.push(listener), () => undefined),
    close: () => undefined,
    call: () => Promise.resolve({ hidden_finished: 0, terminals: [] }),
  };
  return { connection: connection as unknown as HcConnection, close: (error) => closes.at(-1)?.(error) };
}

describe("a host that keeps its uplink but never answers (doriterm#4095): the client backs off", () => {
  test("each dial opens and the relay closes it 4408 'no host data in time'; redials slow down on one socket", async () => {
    jest.useFakeTimers();
    const dials: { readonly at: number; readonly bestOf: number | undefined }[] = [];
    let now = 0;
    let current: ReturnType<typeof openSession> | undefined;
    const store = new ConnectionStore(
      RELAY,
      (_settings, _signal, _deps, options?: OpenOptions): Promise<OpenConnection> => {
        dials.push({ at: now, bestOf: options?.bestOf });
        current = openSession();
        return Promise.resolve({ connection: current.connection, path: "relay" });
      },
      () => undefined,
      {},
      undefined,
      undefined,
      () => 0.5,
    );
    const advance = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0; left -= 250) {
        now += Math.min(250, left);
        jest.advanceTimersByTime(Math.min(250, left));
        // oxlint-disable-next-line no-await-in-loop -- each step lets the store act on the time that passed
        await turns();
      }
    };
    store.start();
    await turns();
    // Eight cycles: the session is open for the relay's pending timeout, then closed host-silent; wait for the next dial.
    for (let cycle = 0; cycle < 8; cycle += 1) {
      const before = dials.length;
      // oxlint-disable-next-line no-await-in-loop -- the cycles run in order
      await advance(PENDING_TIMEOUT_MS);
      current?.close(hostSilent());
      // oxlint-disable-next-line no-await-in-loop -- wait out the store's redial delay
      for (let waited = 0; dials.length === before && waited < 600_000; waited += 250) await advance(250);
    }
    store.stop();
    const waits = dials.slice(1).map((dial, i) => dial.at - (dials[i]?.at ?? 0) - PENDING_TIMEOUT_MS);
    // A host that stays silent is a host that is not serving: every redial after its close goes out on one socket, and the
    // waits climb the host-offline ladder instead of restarting at the shortest step.
    expect(dials.slice(1).every((dial) => dial.bestOf === 1)).toBe(true);
    expect(waits.slice(0, 4)).toEqual([...HOST_OFFLINE_BACKOFF_MS].slice(0, 4));
  });

  test("a session the host serves for SERVING_PROOF_MS ends the streak: its next drop starts over at best-of-3", async () => {
    jest.useFakeTimers();
    const dials: (number | undefined)[] = [];
    let current: ReturnType<typeof openSession> | undefined;
    const store = new ConnectionStore(
      RELAY,
      (_settings, _signal, _deps, options?: OpenOptions): Promise<OpenConnection> => {
        dials.push(options?.bestOf);
        current = openSession();
        return Promise.resolve({ connection: current.connection, path: "relay" });
      },
      () => undefined,
      {},
      undefined,
      undefined,
      () => 0.5,
    );
    store.start();
    await turns();
    jest.advanceTimersByTime(PENDING_TIMEOUT_MS);
    current?.close(hostSilent());
    await turns();
    jest.advanceTimersByTime(HOST_OFFLINE_BACKOFF_MS[0]);
    await turns();
    expect(dials).toEqual([undefined, 1]);
    // The host answers again: the session stays up past the proof window, then drops for an ordinary reason.
    jest.advanceTimersByTime(SERVING_PROOF_MS);
    current?.close(new RelayCloseError(1006, ""));
    await turns();
    jest.advanceTimersByTime(1_000);
    await turns();
    expect(dials).toEqual([undefined, 1, undefined]);
    store.stop();
  });
});
