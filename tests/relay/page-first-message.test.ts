import type { HcConnection } from "@doriface/client";
import { generateX25519, base64urlEncode, type KeyPair, rawStaticKey } from "@doriface/crypto";
import type { CreateSocket, FirstMessages } from "@doriface/relay-client";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect } from "../../apps/web/src/connection/connect.ts";
import { firstMessagesIn } from "../../apps/web/src/connection/first-messages.ts";
import type { RelayDeps } from "../../apps/web/src/connection/relay-deps.ts";
import { DEFAULT_SETTINGS } from "../../apps/web/src/connection/settings.ts";
import { SuitePins } from "../../apps/web/src/connection/suite-pins.ts";
import { memoryStore } from "../../apps/web/src/storage/idb.ts";
import { RELAYED_STOP_MS, type RelayedHost, startRelayedHost } from "./support/relayed-host.ts";
import { startRelayWorker } from "./support/worker-relay.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("../../apps/web/src/connection/store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

/** What the page's own connect does with a relay that takes a first message with the dial, and with one that does not (#1271). */
const OFFER = "doriface.first.v1";

interface Socket {
  readonly offered: boolean;
  readonly ws: WebSocket;
}

/** A browser that pairs once and connects as the page does, with every socket it opened. */
async function browser(host: RelayedHost) {
  const device: KeyPair = generateX25519();
  await host.pair(device, "browser");
  const kept = new Map<string, string>();
  const memory: FirstMessages = firstMessagesIn({
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  });
  const sockets: Socket[] = [];
  let next: (() => void) | undefined;
  const createSocket: CreateSocket = (url, protocols) => {
    // The page's store names the production relay whatever its settings say: a test never dials it.
    if (new URL(url).hostname !== "127.0.0.1") throw new Error(`a test dialed ${new URL(url).hostname}`);
    const ws = host.createSocket(url, protocols);
    sockets.push({ offered: protocols?.includes(OFFER) === true, ws });
    next?.();
    return ws;
  };
  const deps: RelayDeps = {
    loadDeviceKey: () => Promise.resolve(rawStaticKey(device)),
    pins: new SuitePins(memoryStore()),
    createSocket,
    firstMessages: memory,
  };
  const settings = {
    ...DEFAULT_SETTINGS,
    mode: "relay" as const,
    relayUrl: host.relayUrl,
    hostId: host.hostId,
    hostKey: base64urlEncode(host.hostKey),
  };
  const store = new ConnectionStore(
    settings,
    (_locked, signal, _deps, options) => connect(settings, signal, deps, options),
    () => undefined,
  );
  /** Runs `on` for the next socket this page opens. */
  const onNext = (on: (ws: WebSocket) => void): void => {
    next = () => {
      next = undefined;
      const opened = sockets.at(-1);
      if (opened !== undefined) on(opened.ws);
    };
  };
  return { sockets, memory, store, onNext, open: () => connect(settings, undefined, deps, { deadlineMs: 20_000 }) };
}

const carriedBy = ({ offered, ws }: Socket) => ({ offered, answer: ws.protocol });

describe.each([
  ["on", { offered: true, answer: OFFER }],
  ["off", { offered: false, answer: "" }],
] as const)("a relay with first messages %s", (setting, second) => {
  let host: RelayedHost;
  let page: Awaited<ReturnType<typeof browser>>;
  beforeAll(async () => {
    host = await startRelayedHost(`first-${setting}`, {
      startRelay: () => startRelayWorker({ vars: { FIRST_MESSAGE: setting } }).ready,
    });
    page = await browser(host);
  }, 120_000);
  afterAll(() => host.stop(), RELAYED_STOP_MS);

  test("the first connect asks; the next one and a resume go by the relay's word, and both sessions work", async () => {
    const { sockets, memory, open } = page;
    const first = await open();
    await first.connection.call("server.status", {});
    expect(memory.has(host.relayUrl)).toBe(setting === "on");
    first.connection.close();

    const { connection, session } = await open();
    await connection.call("server.status", {});
    if (session === undefined) throw new Error("no session to resume");
    session.secure.allowResume();
    const detached = Promise.withResolvers<void>();
    session.secure.onDetached(() => detached.resolve());
    sockets[1]?.ws.close(4000, "the network went");
    await detached.promise;
    const abort = new AbortController();
    await session.secure.resume(await session.redial(abort.signal));
    await connection.call("server.status", {});
    connection.close();
    expect(sockets.map(carriedBy)).toEqual([{ offered: false, answer: "" }, second, second]);
  });

  test("keys typed while the page comes back arrive once each, in order, though a dial's socket dies as it opens", async () => {
    const { sockets, store, onNext } = page;
    const from = sockets.length;
    const opened = Promise.withResolvers<HcConnection>();
    const stop = store.subscribe(() => {
      if (store.state.phase === "open") opened.resolve(store.state.connection);
    });
    store.start();
    const connection = await opened.promise;
    const { address } = await connection.call("terminal.run", {
      argv: ["sh", "-c", "stty raw -echo; printf ready:; exec cat"],
      cwd: "/tmp",
    });
    const view = await connection.attach({ terminal: address, cols: 80, rows: 24 });
    let shown = "";
    const waits = new Set<() => void>();
    view.onData((bytes) => {
      shown += new TextDecoder().decode(bytes);
      for (const heard of waits) heard();
    });
    const shows = (text: string): Promise<void> =>
      new Promise((resolve) => {
        const heard = (): void => {
          if (!shown.includes(text)) return;
          waits.delete(heard);
          resolve();
        };
        waits.add(heard);
        heard();
      });
    await shows("ready:");
    const comesBack = async ([key, ...rest]: readonly string[], dies: boolean): Promise<void> => {
      if (key === undefined) return undefined;
      if (dies) onNext((ws) => ws.addEventListener("open", () => ws.close(4000, "the network went again")));
      sockets.at(-1)?.ws.close(4000, "the network went");
      view.write(key);
      await shows(key);
      return comesBack(rest, !dies);
    };
    const keys = ["<a>", "<b>", "<c>", "<d>", "<e>", "<f>"];
    await comesBack(keys, false);
    await connection.call("server.status", {});
    expect(shown.slice(shown.indexOf("<"))).toBe(keys.join(""));
    expect(store.state.phase).toBe("open");
    expect(sockets.slice(from).filter(({ offered }) => offered).length > 0).toBe(setting === "on");
    stop();
    store.stop();
  });
});
