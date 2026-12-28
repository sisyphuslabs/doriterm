import { afterEach, expect, jest, test } from "bun:test";
import { type HcConnection, HcTimeoutError } from "@doriface/client";
import { CloseCode } from "@doriface/relay-client";
import type { OpenConnection } from "./connect.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import type { ConnectionState } from "./store.ts";
import { LinkCloseError } from "./ws-link.ts";
import { silentFrames } from "./silent-frames.test-support.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

const RELAY: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId: "h0st",
  hostKey: "k3y",
};

afterEach(() => jest.useRealTimers());

/** An open connection whose drop the test reports, and whose calls time out as the real client's do. */
function live(): { readonly connection: HcConnection; readonly drop: (error?: Error) => void } {
  const listeners: ((error?: Error) => void)[] = [];
  const drop = (error?: Error): void => {
    for (const listener of listeners) listener(error);
  };
  const connection = {
    ...silentFrames,
    hello: { core: { id: "c0re", name: "" } },
    onClose: (listener: (error?: Error) => void) => (listeners.push(listener), () => undefined),
    close: () => drop(undefined),
    call: (method: string, _params: unknown, options: { readonly timeoutMs?: number } = {}) =>
      new Promise((_resolve, reject) => {
        if (options.timeoutMs !== undefined)
          setTimeout(() => reject(new HcTimeoutError(method, options.timeoutMs ?? 0)), options.timeoutMs);
      }),
  };
  return { connection: connection as unknown as HcConnection, drop };
}

function reached(store: { subscribe: (fn: () => void) => () => void; state: ConnectionState }, phase: string) {
  return new Promise<void>((resolve) => {
    const read = (): void => {
      if (store.state.phase !== phase) return;
      off();
      resolve();
    };
    const off = store.subscribe(read);
    read();
  });
}

async function flush(turns = 5): Promise<void> {
  if (turns === 0) return;
  await Promise.resolve();
  await flush(turns - 1);
}

const dropOf = (state: ConnectionState) => (state.phase === "failed" ? state.drop : "not failed");

test("a live link the host side closes carries its close code, wrapped or not", async () => {
  const link = live();
  const store = new ConnectionStore(RELAY, () =>
    Promise.resolve({ connection: link.connection, path: "relay" as const }),
  );
  store.start();
  await reached(store, "open");
  link.drop(new Error("hung up", { cause: new LinkCloseError(CloseCode.HostOffline, "") }));
  await reached(store, "failed");
  expect(dropOf(store.state)).toEqual({ code: CloseCode.HostOffline, byClient: false });
  store.stop();
});

test("a link this client closed after its wake check went unanswered is a drop by the client", async () => {
  jest.useFakeTimers();
  const link = live();
  const store = new ConnectionStore(RELAY, () =>
    Promise.resolve({ connection: link.connection, path: "relay" as const }),
  );
  store.start();
  await reached(store, "open");
  const failed = reached(store, "failed");
  store.retryNow();
  await flush();
  jest.advanceTimersByTime(10_000);
  await failed;
  expect(dropOf(store.state)).toEqual({ code: undefined, byClient: true });
  store.stop();
});

test("an attempt that never opened is no drop", async () => {
  const store = new ConnectionStore(RELAY, (): Promise<OpenConnection> => Promise.reject(new Error("refused")));
  store.start();
  await reached(store, "failed");
  expect(dropOf(store.state)).toBeUndefined();
  store.stop();
});

const outdated = (): Error =>
  new Error("the connection closed", { cause: new LinkCloseError(4415, "the core changed") });

test("a prepared answer that was out of date is followed by the next dial at once; a second in a row waits as any lost link", async () => {
  const links = [live(), live(), live()];
  let dials = 0;
  const store = new ConnectionStore(RELAY, () => {
    const link = links[dials];
    dials += 1;
    if (link === undefined) throw new Error("one dial too many");
    return Promise.resolve({ connection: link.connection, path: "relay" as const });
  });
  const phases: string[] = [];
  store.subscribe(() => phases.push(store.state.phase));
  store.start();
  await reached(store, "open");
  phases.length = 0;

  links[0]?.drop(outdated());
  expect(dials).toBe(2);
  await reached(store, "open");
  expect(phases).not.toContain("failed");

  links[1]?.drop(outdated());
  expect(dials).toBe(2);
  expect(dropOf(store.state)).toEqual({ code: 4415, byClient: false });
  store.stop();
});
