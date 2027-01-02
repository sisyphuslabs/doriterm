import { afterEach, expect, jest, test } from "bun:test";
import { type HcConnection, HcTimeoutError } from "@doriface/client";
import { CloseCode } from "@doriface/relay-client";
import { LoopbackTokenError } from "./connect.ts";
import { type OpenConnection } from "./open-connection.ts";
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

const LOOPBACK: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "loopback",
  loopbackUrl: "ws://127.0.0.1:9/v1/hc",
  token: "t0ken",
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

/** A page on this computer's host whose link dropped, and what each dial after that meets (#5578). */
async function afterRestart(dials: readonly ("refused" | "taken")[]) {
  jest.useFakeTimers();
  const first = live();
  let dialed = 0;
  const store = new ConnectionStore(LOOPBACK, () => {
    const meets = dialed === 0 ? "first" : dials[dialed - 1];
    dialed += 1;
    if (meets === "refused") return Promise.reject(new LoopbackTokenError());
    const { connection } = meets === "first" ? first : live();
    return Promise.resolve({ connection, path: "loopback" as const });
  });
  store.start();
  await reached(store, "open");
  first.drop();
  await reached(store, "failed");
  /** Lets the wait before the next dial pass; resolves once that dial has ended in `phase`. */
  const dialAgain = async (phase: "open" | "failed"): Promise<void> => {
    if (store.state.phase === "failed") jest.advanceTimersByTime(store.state.retryInMs ?? 0);
    await reached(store, "connecting");
    await reached(store, phase);
  };
  return { store, dialAgain, kept: first.connection };
}

test("a page its restarting host refuses once comes back by itself, with the workspace kept meanwhile (#5578)", async () => {
  const { store, dialAgain, kept } = await afterRestart(["refused", "taken"]);
  await dialAgain("failed");
  expect(store.state).toMatchObject({ stale: kept });
  await dialAgain("open");
  store.stop();
});

test("a token refused twice in a row takes the workspace's place on screen, and is dialed on (#5578)", async () => {
  const { store, dialAgain } = await afterRestart(["refused", "refused", "taken"]);
  await dialAgain("failed");
  await dialAgain("failed");
  expect(store.state).toMatchObject({ stale: null, error: new LoopbackTokenError() });
  await dialAgain("open");
  store.stop();
});

test("what an earlier page kept stands in until the first connection, over failures and a new start (#3232)", async () => {
  jest.useFakeTimers();
  const host = live();
  const kept = live().connection;
  let up = false;
  const opened: OpenConnection = { connection: host.connection, path: "loopback" };
  const store = new ConnectionStore(
    LOOPBACK,
    async () => {
      if (!up) throw new LinkCloseError(1011, "host unreachable");
      return opened;
    },
    () => undefined,
  );
  store.start();
  store.remember(kept);
  expect(store.state).toMatchObject({ phase: "connecting", stale: kept });
  await reached(store, "failed");
  expect(store.state).toMatchObject({ phase: "failed", stale: kept });
  // The desktop app starts again once its own host runs, on a new address.
  up = true;
  store.update({ ...LOOPBACK, loopbackUrl: "ws://127.0.0.1:10/v1/hc" });
  expect(store.state).toMatchObject({ phase: "connecting", stale: kept });
  await reached(store, "open");
  store.remember(kept);
  expect(store.state.phase).toBe("open");
  store.start();
  expect(store.state).toMatchObject({ phase: "connecting", stale: null });
  store.stop();
});
