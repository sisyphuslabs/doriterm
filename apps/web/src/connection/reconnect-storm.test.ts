import type { HcConnection } from "@doriface/client";
import { base64urlEncode, CloseCode, generateEd25519, generateX25519, hostIdOf, rawStaticKey } from "@doriface/crypto";
import { clientSocketCount, RelayCloseError } from "@doriface/relay-client";
import { afterEach, describe, expect, jest, test } from "bun:test";
import { connect } from "./connect.ts";
import { type OpenConnection, type OpenOptions } from "./open-connection.ts";
import { MeshConnections } from "./mesh-connections.ts";
import type { PageSight } from "./poll-while-visible.ts";
import { DialBudget } from "./relay-dial-budget.ts";
import { ResumeAbandonedError, SessionResumer } from "./session-resume.ts";
import { fakeSession, turns } from "./session-resume.test-support.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS, type MemberTarget } from "./settings.ts";
import type { ReconnectSight, WakeWindow } from "./visibility-watch.ts";
import { resumeOnWake } from "./wake.ts";
import { SuitePins } from "./suite-pins.ts";
import { memoryStore } from "../storage/idb.ts";
import { silentFrames } from "./silent-frames.test-support.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
const { BACKGROUND_OFFLINE_BACKOFF_MS, HOST_OFFLINE_BACKOFF_MS } = await import("./reconnect-delay.ts");
/** The middle of the jitter: every jittered wait is exactly its step. */
const unjittered = (): number => 0.5;
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());

const RELAY: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId: "a".repeat(26),
  hostKey: "k".repeat(43),
};

const member = (hostId: string, hostName = hostId): MemberTarget => ({
  hostId,
  hostName,
  hostKey: `key-${hostId}`,
  directUrl: "",
});

const hostOfflineError = (): Error => new RelayCloseError(CloseCode.HostOffline, "host offline");

function standIn(name = ""): {
  readonly connection: HcConnection;
  readonly closes: ((error?: Error) => void)[];
  readonly calls: string[];
  readonly closed: () => boolean;
} {
  const closes: ((error?: Error) => void)[] = [];
  const calls: string[] = [];
  let isClosed = false;
  const connection = {
    ...silentFrames,
    hello: { core: { id: "c0re", name } },
    onClose: (listener: (error?: Error) => void) => (closes.push(listener), () => undefined),
    close: () => {
      isClosed = true;
    },
    call: (method: string) => {
      calls.push(method);
      return Promise.resolve({ hidden_finished: 0, terminals: [] });
    },
  };
  return { connection: connection as unknown as HcConnection, closes, calls, closed: () => isClosed };
}

/** Injectable page visibility and window wake events, matching `poll-while-visible.test.ts`. */
function sightRig(initial: DocumentVisibilityState = "visible") {
  const pageListeners = new Set<() => void>();
  const winListeners = { focus: new Set<() => void>(), online: new Set<() => void>() };
  const page: PageSight & { visibilityState: DocumentVisibilityState } = {
    visibilityState: initial,
    addEventListener: (_, listener) => pageListeners.add(listener),
    removeEventListener: (_, listener) => pageListeners.delete(listener),
  };
  const win: WakeWindow = {
    addEventListener: (type, listener) => winListeners[type].add(listener),
    removeEventListener: (type, listener) => winListeners[type].delete(listener),
  };
  const sight: ReconnectSight = { page, win };
  return {
    sight,
    page,
    win,
    setVisibility: (state: DocumentVisibilityState) => {
      page.visibilityState = state;
      for (const listener of Array.from(pageListeners)) listener();
    },
    focus: () => {
      for (const listener of Array.from(winListeners.focus)) listener();
    },
    online: () => {
      for (const listener of Array.from(winListeners.online)) listener();
    },
    listenerCount: () => pageListeners.size + winListeners.focus.size + winListeners.online.size,
  };
}

describe("visibility pause for offline reconnect loops", () => {
  test("hidden tab pauses SessionResumer retry timers, and visibilitychange -> visible triggers an immediate 0ms dial", async () => {
    jest.useFakeTimers();
    const rig = sightRig("visible");
    const away = fakeSession(["refused"]);
    let now = 0;
    const resumer = new SessionResumer(
      away.session,
      { resuming: () => undefined, now: () => now, sight: rig.sight },
      60_000,
    );
    resumer.start(new Error("dropped"));
    await turns();
    expect(away.calls.resumes).toBe(1);

    // Tab hides before the 250 ms backoff fires: no further dials even after 100 s.
    rig.setVisibility("hidden");
    for (let step = 0; step < 20; step += 1) {
      now += 5_000;
      jest.advanceTimersByTime(5_000);
      // oxlint-disable-next-line no-await-in-loop -- step virtual clock forward while hidden
      await turns();
    }
    expect(away.calls.resumes).toBe(1);
    expect(away.calls.abandoned).toEqual([]);
    expect(resumer.active).toBe(true);

    // Returning to visible wakes immediately at 0 ms (no timer advance needed) and resumes normal I/O.
    away.hostBack();
    rig.setVisibility("visible");
    await turns();
    expect(away.calls.resumes).toBe(2);
    expect(resumer.active).toBe(false);
    expect(away.session.secure.detached).toBe(false);
    expect(away.session.secure.closed).toBe(false);
    expect(rig.listenerCount()).toBe(0);
  });

  test("window.focus and window.online wake a paused SessionResumer at 0ms, while online while hidden stays paused", async () => {
    jest.useFakeTimers();
    const rig = sightRig("hidden");
    const away = fakeSession(["refused"]);
    const resumer = new SessionResumer(away.session, { resuming: () => undefined, sight: rig.sight });
    resumer.start(new Error("dropped"));
    await turns();
    expect(away.calls.resumes).toBe(0);

    // online while hidden does not dial.
    rig.online();
    await turns();
    expect(away.calls.resumes).toBe(0);

    // window.focus triggers an immediate 0 ms dial.
    rig.focus();
    await turns();
    expect(away.calls.resumes).toBe(1);

    // Still hidden after failure -> parks again; becoming visible + online wakes immediately.
    jest.advanceTimersByTime(60_000);
    await turns();
    expect(away.calls.resumes).toBe(1);

    away.hostBack();
    rig.page.visibilityState = "visible";
    rig.online();
    await turns();
    expect(away.calls.resumes).toBe(2);
    expect(resumer.active).toBe(false);
  });

  test("hidden tab pauses ConnectionStore offline retry timers and resumes at 0ms on visible, focus, or online without touching live sessions", async () => {
    jest.useFakeTimers();
    const rig = sightRig("visible");
    const live = standIn("studio");
    let attempts = 0;
    let shouldOpen = false;
    const store = new ConnectionStore(
      RELAY,
      (): Promise<OpenConnection> => {
        attempts += 1;
        return shouldOpen
          ? Promise.resolve({ connection: live.connection, path: "relay" })
          : Promise.reject(hostOfflineError());
      },
      () => undefined,
      {},
      () => 0,
      rig.sight,
    );
    // Also attach resumeOnWake as the real app does to verify zero duplicate dials on the same visible tick.
    resumeOnWake(store, {
      on: (type, listener) => {
        if (type === "online") rig.win.addEventListener("online", listener);
      },
      visibility: {
        state: () => rig.page.visibilityState,
        listen: (listener) => rig.page.addEventListener("visibilitychange", listener),
      },
    });

    store.start();
    await turns();
    expect(attempts).toBe(1);
    expect(store.state.phase).toBe("failed");

    // Hide the tab: retry timer pauses completely for 120 s (0 extra dials).
    rig.setVisibility("hidden");
    jest.advanceTimersByTime(120_000);
    await turns();
    expect(attempts).toBe(1);

    // online while hidden does not dial.
    rig.online();
    await turns();
    expect(attempts).toBe(1);

    // window.focus wakes at 0 ms (still fails, re-pauses because hidden).
    rig.focus();
    await turns();
    expect(attempts).toBe(2);
    jest.advanceTimersByTime(60_000);
    await turns();
    expect(attempts).toBe(2);

    // visibilitychange -> visible wakes at 0 ms with exactly ONE dial (no double-dial with resumeOnWake) and normal I/O.
    shouldOpen = true;
    rig.setVisibility("visible");
    await turns();
    expect(attempts).toBe(3);
    expect(store.state.phase).toBe("open");
    if (store.state.phase === "open") {
      expect(await store.state.connection.call("terminal.list")).toEqual({ hidden_finished: 0, terminals: [] });
      expect(live.calls).toEqual(["terminal.list"]);
    }
    const callsBeforeHide = live.calls.length;

    // Live open session stays untouched on hide and window.focus (no close, no wake probe).
    rig.setVisibility("hidden");
    jest.advanceTimersByTime(60_000);
    await turns();
    expect(live.closed()).toBe(false);
    expect(store.state.phase).toBe("open");
    rig.focus();
    await turns();
    expect(live.calls.length).toBe(callsBeforeHide);
    expect(store.state.phase).toBe("open");
    store.stop();
  });
});

describe("bestOf socket counts on initial connect vs reconnect and post-4404 retries", () => {
  test("ConnectionStore uses default bestOf (3) on initial attempt === 0, and bestOf: 1 on attempt > 0 and after 4404", async () => {
    jest.useFakeTimers();
    const seen: (number | undefined)[] = [];
    const live = standIn("studio");
    let mode: "offline" | "open" = "offline";
    const store = new ConnectionStore(
      RELAY,
      (_settings, _signal, _deps, options?: OpenOptions): Promise<OpenConnection> => {
        seen.push(options?.bestOf);
        return mode === "open"
          ? Promise.resolve({ connection: live.connection, path: "relay" })
          : Promise.reject(hostOfflineError());
      },
      () => undefined,
      {},
      undefined,
      undefined,
      unjittered,
    );

    store.start();
    await turns();
    // Initial attempt === 0 leaves bestOf unset -> clientSocketCount resolves to 3 on a named relay.
    expect(seen).toEqual([undefined]);
    expect(clientSocketCount({ relayUrl: RELAY.relayUrl, bestOf: seen[0] })).toBe(3);

    // attempt 1 and attempt 2, each after its 4404's offline wait, use bestOf: 1.
    jest.advanceTimersByTime(HOST_OFFLINE_BACKOFF_MS[0]);
    await turns();
    jest.advanceTimersByTime(HOST_OFFLINE_BACKOFF_MS[1]);
    await turns();
    expect(seen).toEqual([undefined, 1, 1]);
    expect(clientSocketCount({ relayUrl: RELAY.relayUrl, bestOf: seen[1] })).toBe(1);

    // Session opens on attempt 3 and stays stable (> 10 s), then drops with ResumeAbandonedError(cause: 4404).
    mode = "open";
    jest.advanceTimersByTime(HOST_OFFLINE_BACKOFF_MS[2]);
    await turns();
    expect(store.state.phase).toBe("open");
    jest.advanceTimersByTime(10_000);
    mode = "offline";
    live.closes.at(-1)?.(new ResumeAbandonedError(hostOfflineError()));
    await turns();
    // Even though stability reset attempt to 0, the 4404 cause keeps bestOf: 1.
    jest.advanceTimersByTime(HOST_OFFLINE_BACKOFF_MS[0]);
    await turns();
    expect(seen.at(-1)).toBe(1);
    store.stop();
  });

  test("connect() keeps bestOf: 3 on initial online connect and drops retries to bestOf: 1 on a named relay", async () => {
    let opened = 0;
    let mode: "online" | "offline" = "online";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, srv) => (srv.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
      websocket: {
        open: (ws) => {
          opened += 1;
          if (mode === "offline") ws.close(CloseCode.HostOffline, "host offline");
        },
        message: (ws, message) => {
          if (mode === "online" && message === "ping") ws.send("pong");
          // Close after Noise message 1 arrives on the winning socket so connect() exits fast after proving socket count.
          if (mode === "online" && typeof message !== "string") ws.close(CloseCode.IdleTimeout, "probe done");
        },
      },
    });
    const redirect = (url: string) =>
      new WebSocket(url.replace(/^wss:\/\/relay\.example(:\d+)?/, `ws://127.0.0.1:${server.port}`));
    const device = rawStaticKey(generateX25519());
    const settings: ConnectionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "relay",
      relayUrl: "https://relay.example",
      hostId: hostIdOf(generateEd25519().publicKey),
      hostKey: base64urlEncode(generateX25519().publicKey),
    };
    const budget = new DialBudget(45);
    const deps = {
      loadDeviceKey: () => Promise.resolve(device),
      dials: budget,
      createSocket: redirect,
      pins: new SuitePins(memoryStore()),
    };
    try {
      // Initial online connect (bestOf unset -> 3 sockets raced, fastest kept).
      mode = "online";
      opened = 0;
      await connect(settings, undefined, deps, {}).catch(() => undefined);
      expect(opened).toBe(3);

      // Reconnect retry / offline probe (bestOf: 1 -> single socket).
      mode = "offline";
      opened = 0;
      await connect(settings, undefined, deps, { bestOf: 1 }).catch(() => undefined);
      expect(opened).toBe(1);
    } finally {
      await server.stop(true);
    }
  });
});

describe("progressive backoff for unselected offline mesh members", () => {
  test("unselected offline member backs off 30s -> 60s -> 120s and wakes at 0ms on selection or peer presence", async () => {
    jest.useFakeTimers();
    const liveA = standIn("alpha");
    const liveB = standIn("beta");
    const bDelays: number[] = [];
    const bBestOf: (number | undefined)[] = [];
    let bOnline = false;
    let bAttempts = 0;

    const initial: ConnectionSettings = {
      ...RELAY,
      hostId: "a",
      hostName: "alpha",
      hostKey: "key-a",
      members: [member("a", "alpha"), member("b", "beta")],
    };
    const mesh = new MeshConnections(initial, (settings, save) => {
      const store = new ConnectionStore(
        settings,
        (target, _signal, _deps, options?: OpenOptions): Promise<OpenConnection> => {
          if (target.hostId === "a") return Promise.resolve({ connection: liveA.connection, path: "relay" });
          bAttempts += 1;
          bBestOf.push(options?.bestOf);
          return bOnline
            ? Promise.resolve({ connection: liveB.connection, path: "relay" })
            : Promise.reject(hostOfflineError());
        },
        save,
        {},
        undefined,
        undefined,
        unjittered,
      );
      if (settings.hostId === "b") {
        store.subscribe(() => {
          if (store.state.phase === "failed" && store.state.retryInMs !== null) bDelays.push(store.state.retryInMs);
        });
      }
      return store;
    });

    try {
      mesh.start();
      await turns();
      expect(mesh.state.phase).toBe("open");
      expect(bAttempts).toBe(1);
      expect(bDelays).toEqual([30_000]);

      // Nothing fires at 10 s or 29.999 s; fires at 30 s -> backs off to 60 s.
      jest.advanceTimersByTime(29_999);
      await turns();
      expect(bAttempts).toBe(1);
      jest.advanceTimersByTime(1);
      await turns();
      expect(bAttempts).toBe(2);
      expect(bDelays).toEqual([30_000, 60_000]);

      // Fires at 60 s -> backs off to 120 s.
      jest.advanceTimersByTime(60_000);
      await turns();
      expect(bAttempts).toBe(3);
      expect(bDelays).toEqual([30_000, 60_000, 120_000]);

      // Fires at 120 s -> stays capped at 120 s; every retry used bestOf: 1.
      jest.advanceTimersByTime(120_000);
      await turns();
      expect(bAttempts).toBe(4);
      expect(bDelays).toEqual([...BACKGROUND_OFFLINE_BACKOFF_MS, 120_000]);
      expect(bBestOf).toEqual([undefined, 1, 1, 1]);

      // An online peer signals B's presence while B is unselected and waiting 120 s -> wakes immediately at 0 ms.
      mesh.signalPresence("b");
      await turns();
      expect(bAttempts).toBe(5);

      // Selecting B while B is waiting in 120 s backoff wakes B immediately at 0 ms and connects with normal I/O.
      bOnline = true;
      mesh.select("b");
      await turns();
      expect(bAttempts).toBe(6);
      expect(mesh.settings.hostId).toBe("b");
      expect(mesh.state.phase).toBe("open");
      if (mesh.state.phase === "open") {
        expect(await mesh.state.connection.call("terminal.list")).toEqual({ hidden_finished: 0, terminals: [] });
        expect(liveB.calls).toEqual(["terminal.list"]);
      }
    } finally {
      mesh.stop();
    }
  });

  test("unselected offline member auto-reconnects when coming back online without user selection", async () => {
    jest.useFakeTimers();
    const liveA = standIn("alpha");
    const liveB = standIn("beta");
    let bOnline = false;
    let bAttempts = 0;

    const initial: ConnectionSettings = {
      ...RELAY,
      hostId: "a",
      hostName: "alpha",
      hostKey: "key-a",
      members: [member("a", "alpha"), member("b", "beta")],
    };
    const mesh = new MeshConnections(initial, (settings, save) => {
      return new ConnectionStore(
        settings,
        (target): Promise<OpenConnection> => {
          if (target.hostId === "a") return Promise.resolve({ connection: liveA.connection, path: "relay" });
          bAttempts += 1;
          return bOnline
            ? Promise.resolve({ connection: liveB.connection, path: "relay" })
            : Promise.reject(hostOfflineError());
        },
        save,
        {},
        undefined,
        undefined,
        unjittered,
      );
    });

    try {
      mesh.start();
      await turns();
      expect(bAttempts).toBe(1);
      expect(mesh.entries().find((entry) => entry.target.hostId === "b")?.state.phase).toBe("failed");

      // Host B comes back online while still unselected; its next scheduled 30 s probe auto-reconnects with normal I/O.
      bOnline = true;
      jest.advanceTimersByTime(30_000);
      await turns();
      expect(bAttempts).toBe(2);
      const entryB = mesh.entries().find((entry) => entry.target.hostId === "b");
      expect(entryB?.state.phase).toBe("open");
      if (entryB?.state.phase === "open") {
        expect(await entryB.state.connection.call("terminal.list")).toEqual({ hidden_finished: 0, terminals: [] });
        expect(liveB.calls).toEqual(["terminal.list"]);
      }
    } finally {
      mesh.stop();
    }
  });
});
