import { afterEach, describe, expect, test } from "bun:test";
import { type ClientConnectOptions, RELAY_CONNECT_TIMEOUT_MS, connectRelayClient } from "./connector.ts";
import { createDialMemory, DIAL_MEMORY_MAX_AGE_MS } from "./dial-memory.ts";
import { RelayCloseError } from "./link.ts";
import type { WebSocketLink } from "./websocket-link.ts";

interface Accepted {
  readonly index: number;
  readonly binary: Uint8Array[];
  readonly closed: Promise<number>;
}

interface FakeRelay {
  readonly url: string;
  /** The sockets in the order they were dialed; one whose upgrade is still held is not there yet. */
  readonly accepted: Accepted[];
  /** Every text the clients sent. */
  readonly texts: string[];
  /** Resolves once `count` sockets are open. */
  readonly opened: (count: number) => Promise<void>;
  /** A CreateSocket that sends a named relay's sockets here instead, as DNS would send them to an edge. */
  readonly redirect: (url: string) => WebSocket;
  readonly stop: () => Promise<void>;
}

/**
 * A relay stand-in; its options go by the order the sockets were dialed in. A socket opens once `held` settles, and then
 * gets the relay's first text (`c:0`), or the close `refuses` names. No `ping` is ever answered.
 */
function fakeRelay(behaviour: {
  readonly held?: (index: number) => Promise<void> | undefined;
  readonly refuses?: (index: number) => number | undefined;
  readonly silent?: boolean;
}): FakeRelay {
  const accepted: Accepted[] = [];
  const texts: string[] = [];
  let dialed = 0;
  let open = 0;
  const waiters: { readonly count: number; readonly resolve: () => void }[] = [];
  const closers = new Map<number, (code: number) => void>();
  const server = Bun.serve<{ index: number }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, srv) => {
      const index = dialed++;
      await behaviour.held?.(index);
      return srv.upgrade(request, { data: { index } }) ? undefined : new Response("upgrade", { status: 426 });
    },
    websocket: {
      open: (ws) => {
        const closed = Promise.withResolvers<number>();
        closers.set(ws.data.index, closed.resolve);
        accepted[ws.data.index] = { index: ws.data.index, binary: [], closed: closed.promise };
        const refusal = behaviour.refuses?.(ws.data.index);
        if (refusal !== undefined) ws.close(refusal, "refused");
        else if (behaviour.silent !== true) ws.send("c:0");
        open += 1;
        for (const waiter of waiters.filter((w) => open >= w.count)) waiter.resolve();
      },
      message: (ws, message) => {
        if (typeof message === "string") texts.push(message);
        else accepted[ws.data.index]?.binary.push(new Uint8Array(message));
      },
      close: (ws, code) => closers.get(ws.data.index)?.(code),
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    accepted,
    texts,
    opened: (count) =>
      open >= count
        ? Promise.resolve()
        : new Promise((resolve) => {
            waiters.push({ count, resolve });
          }),
    redirect: (url) => new WebSocket(url.replace(/^wss:\/\/relay\.example(:\d+)?/, `ws://127.0.0.1:${server.port}`)),
    stop: () => server.stop(true),
  };
}

const hostId = "a".repeat(26);
const relays: FakeRelay[] = [];
afterEach(async () => {
  await Promise.all(relays.splice(0).map((relay) => relay.stop()));
});

function started(relay: FakeRelay): FakeRelay {
  relays.push(relay);
  return relay;
}

/** The close a link ends with, as its RelayCloseError code (1000 for a normal close). */
function closeCodeOf(link: WebSocketLink): Promise<number> {
  return new Promise((resolve) =>
    link.onClose((error) => resolve(error instanceof RelayCloseError ? error.code : 1000)),
  );
}

const dialNamed = (relay: FakeRelay): Promise<WebSocketLink> =>
  connectRelayClient({
    dialMemory: createDialMemory(),
    relayUrl: "https://relay.example",
    hostId,
    createSocket: relay.redirect,
  });

describe("best-of-N relay dial", () => {
  test("a session to a named relay keeps the first of three sockets to open, sends no ping, and closes the others before any data", async () => {
    const others = Promise.withResolvers<void>();
    const relay = started(fakeRelay({ held: (index) => (index === 1 ? undefined : others.promise) }));
    // The other two are still opening: the dial must not wait for them.
    const link = await dialNamed(relay);
    expect(relay.texts).toEqual([]);
    link.send(new Uint8Array([1, 3, 5, 1]));
    others.resolve();
    await relay.opened(3);
    expect(await Promise.all([relay.accepted[0]?.closed, relay.accepted[2]?.closed])).toEqual([1000, 1000]);
    link.send(new Uint8Array([9]));
    await link.drained();
    const kept = closeCodeOf(link);
    link.close();
    await kept;
    expect(await relay.accepted[1]?.closed).toBe(1000);
    expect(relay.accepted.map(({ binary }) => binary.length)).toEqual([0, 2, 0]);
    expect(relay.accepted[1]?.binary[0]).toEqual(new Uint8Array([1, 3, 5, 1]));
  });

  test("a socket that opens first only to be refused does not win: the dial keeps the next one, which carries data", async () => {
    // The relay's edge refuses without asking the Room, so a refused socket opens before the ones the Room takes.
    const others = Promise.withResolvers<void>();
    const relay = started(
      fakeRelay({
        held: (index) => (index === 0 ? undefined : others.promise),
        refuses: (index) => (index === 0 ? 4429 : undefined),
      }),
    );
    const dialing = dialNamed(relay);
    await relay.opened(1);
    expect(await relay.accepted[0]?.closed).toBe(4429);
    others.resolve();
    const link = await dialing;
    link.send(new Uint8Array([7]));
    await link.drained();
    const kept = closeCodeOf(link);
    link.close();
    expect(await kept).toBe(1000);
    await Promise.all(relay.accepted.map(({ closed }) => closed));
    expect(relay.accepted.flatMap(({ binary }) => binary)).toEqual([new Uint8Array([7])]);
    expect(relay.accepted[0]?.binary).toEqual([]);
  });

  test("a relay that says nothing on opening, as for a host that serves no credit, still gives a session", async () => {
    const relay = started(fakeRelay({ silent: true }));
    const link = await dialNamed(relay);
    expect(link.closeCode).toBeUndefined();
    link.close();
  });

  test("the other sockets to a relay on the default HTTPS port go to its edge's other HTTPS ports", async () => {
    // A browser holds back a WebSocket handshake while another to the same address and port is still connecting, so
    // three sockets to one port open one after another and the later ones miss the race (#1418).
    const relay = started(fakeRelay({}));
    const dialed = async (relayUrl: string): Promise<string[]> => {
      const urls: string[] = [];
      const link = await connectRelayClient({
        dialMemory: createDialMemory(),
        relayUrl,
        hostId,
        createSocket: (url) => {
          urls.push(url);
          return relay.redirect(url);
        },
      });
      const closed = closeCodeOf(link);
      link.close();
      await closed;
      return urls.map((url) => new URL(url).port);
    };
    expect(await dialed("https://relay.example")).toEqual(["", "8443", "2053"]);
    expect(await dialed("wss://relay.example:443")).toEqual(["", "8443", "2053"]);
    expect(await dialed("https://relay.example:4443")).toEqual(["4443", "4443", "4443"]);
  });

  test("a refusal still reaches the caller as the kept link's close code", async () => {
    const relay = started(fakeRelay({ refuses: () => 4404 }));
    const outcome = await connectRelayClient({
      dialMemory: createDialMemory(),
      relayUrl: "https://relay.example",
      hostId,
      createSocket: relay.redirect,
    }).then(closeCodeOf, (error: unknown) => (error instanceof RelayCloseError ? error.code : String(error)));
    expect(outcome).toBe(4404);
  });

  test("a refusal reaches the caller well before the connect timeout when the other ports never answer", async () => {
    // A network that silently drops 8443 and 2053: those sockets' TCP connects are accepted and never answered.
    const relay = started(fakeRelay({ refuses: () => 4404 }));
    const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    const startedAt = performance.now();
    const outcome = await connectRelayClient({
      dialMemory: createDialMemory(),
      relayUrl: "https://relay.example",
      hostId,
      createSocket: (url) =>
        new URL(url).port === "" ? relay.redirect(url) : new WebSocket(`ws://127.0.0.1:${silent.port}/`),
    }).then(closeCodeOf, (error: unknown) => (error instanceof RelayCloseError ? error.code : String(error)));
    const tookMs = performance.now() - startedAt;
    silent.stop(true);
    expect(outcome).toBe(4404);
    expect(tookMs).toBeLessThan(RELAY_CONNECT_TIMEOUT_MS / 2);
  });

  test("pairing sessions, proven dials and relays on loopback open one socket", async () => {
    const relay = started(fakeRelay({}));
    const dial = async (options: Partial<ClientConnectOptions>): Promise<number> => {
      const before = relay.accepted.length;
      const link = await connectRelayClient({
        dialMemory: createDialMemory(),
        relayUrl: "https://relay.example",
        hostId,
        ...options,
      });
      const closed = closeCodeOf(link);
      link.close();
      await closed;
      return relay.accepted.length - before;
    };
    const proofs = { proof: () => "proof", refused: () => undefined };
    const named = { createSocket: relay.redirect };
    expect(await dial({ ...named, pairSlot: "7QK" })).toBe(1);
    expect(await dial({ ...named, proofs })).toBe(1);
    expect(await dial({ ...named, bestOf: 1 })).toBe(1);
    expect(await dial({ relayUrl: relay.url })).toBe(1);
    expect(await dial({ relayUrl: relay.url.replace("127.0.0.1", "localhost") })).toBe(1);
  });

  test("cancelling while the sockets are opening rejects with the reason and closes all of them", async () => {
    const never = Promise.withResolvers<void>();
    const relay = started(fakeRelay({ held: () => never.promise }));
    const cancelled = new AbortController();
    const closes: Promise<unknown>[] = [];
    const dialing = connectRelayClient({
      dialMemory: createDialMemory(),
      relayUrl: "https://relay.example",
      hostId,
      createSocket: (url) => {
        const ws = relay.redirect(url);
        closes.push(new Promise((resolve) => ws.addEventListener("close", resolve)));
        return ws;
      },
      signal: cancelled.signal,
    }).catch((error: unknown) => error);
    cancelled.abort(new Error("the person changed the settings"));
    expect(String(await dialing)).toBe("Error: the person changed the settings");
    expect(await Promise.all(closes)).toHaveLength(3);
  });
});

/** One dial through the fake relay with `memory`; `refusePort` fails at once, as a refused connect does. */
const dialWith = async (relay: FakeRelay, memory: ReturnType<typeof createDialMemory>, refusePort?: string) => {
  const ports: string[] = [];
  const link = await connectRelayClient({
    dialMemory: memory,
    relayUrl: "https://relay.example",
    hostId,
    createSocket: (url) => {
      const port = new URL(url).port;
      ports.push(port);
      // A port this network cannot reach: the socket fails at once, as a refused connect does.
      return port === refusePort ? new WebSocket("ws://127.0.0.1:1") : relay.redirect(url);
    },
  });
  const closed = closeCodeOf(link);
  link.close();
  await closed;
  return ports;
};

describe("a dial that remembers the last winner on this network", () => {
  test("the next dial opens one socket, on the port that won", async () => {
    const relay = started(fakeRelay({}));
    const memory = createDialMemory();
    const first = await dialWith(relay, memory);
    expect(first).toEqual(["", "8443", "2053"]);
    const second = await dialWith(relay, memory);
    expect(second).toHaveLength(1);
    expect(first).toContain(second[0] ?? "none");
  });

  test("a remembered port that fails is joined by the others in the same attempt, and not opened again", async () => {
    const relay = started(fakeRelay({}));
    const memory = createDialMemory();
    await dialWith(relay, memory);
    const winner = (await dialWith(relay, memory))[0] ?? "";
    expect(memory.takeFallbacks()).toBe(0);
    const fallback = await dialWith(relay, memory, winner);
    expect(memory.takeFallbacks()).toBe(1);
    expect(fallback[0]).toBe(winner);
    expect(fallback.toSorted()).toEqual(["", "2053", "8443"]);
  });

  test("cancelling while the remembered socket is opening opens no other and counts no fallback", async () => {
    const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    const memory = createDialMemory();
    memory.remember("https://relay.example", 1);
    const cancelled = new AbortController();
    const sockets: WebSocket[] = [];
    const dialing = connectRelayClient({
      dialMemory: memory,
      relayUrl: "https://relay.example",
      hostId,
      createSocket: () => {
        const socket = new WebSocket(`ws://127.0.0.1:${silent.port}/`);
        sockets.push(socket);
        return socket;
      },
      signal: cancelled.signal,
    });
    cancelled.abort(new Error("the person changed the settings"));
    await expect(dialing).rejects.toThrow("the person changed the settings");
    silent.stop(true);
    expect(sockets).toHaveLength(1);
    expect(memory.takeFallbacks()).toBe(0);
  });

  test("a network change, or a winner a day old, races again", async () => {
    const relay = started(fakeRelay({}));
    let now = 0;
    const memory = createDialMemory(() => now);
    await dialWith(relay, memory);
    memory.networkChanged();
    expect(await dialWith(relay, memory)).toHaveLength(3);
    expect(await dialWith(relay, memory)).toHaveLength(1);
    now += DIAL_MEMORY_MAX_AGE_MS;
    expect(await dialWith(relay, memory)).toHaveLength(3);
  });

  test("aborting during the hedged first dial rejects without incrementing fallbacks or opening extra sockets", async () => {
    const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    const memory = createDialMemory();
    memory.remember("https://relay.example", 0);
    const cancelled = new AbortController();
    const firstOpened = Promise.withResolvers<void>();
    let socketsCreated = 0;

    try {
      const dialing = connectRelayClient({
        dialMemory: memory,
        relayUrl: "https://relay.example",
        hostId,
        signal: cancelled.signal,
        createSocket: () => {
          socketsCreated += 1;
          if (socketsCreated === 1) firstOpened.resolve();
          return new WebSocket(`ws://127.0.0.1:${silent.port}/`);
        },
      }).catch((error: unknown) => error);

      await firstOpened.promise;
      cancelled.abort(new Error("caller gave up"));
      expect(String(await dialing)).toBe("Error: caller gave up");
      expect(socketsCreated).toBe(1);
      expect(memory.takeFallbacks()).toBe(0);
    } finally {
      silent.stop(true);
    }
  });

  test("passing an already-aborted signal creates 0 sockets in connectRelayClient", async () => {
    const cancelled = new AbortController();
    cancelled.abort(new Error("already cancelled"));
    const memory = createDialMemory();
    memory.remember("https://relay.example", 0);
    let socketsCreated = 0;
    const createSocket = (url: string): WebSocket => {
      socketsCreated += 1;
      return new WebSocket(url);
    };

    const hedgedError = await connectRelayClient({
      dialMemory: memory,
      relayUrl: "https://relay.example",
      hostId,
      signal: cancelled.signal,
      createSocket,
    }).catch((error: unknown) => error);
    const raceError = await connectRelayClient({
      dialMemory: createDialMemory(),
      relayUrl: "https://relay.example",
      hostId,
      signal: cancelled.signal,
      createSocket,
    }).catch((error: unknown) => error);
    const singleError = await connectRelayClient({
      relayUrl: "https://relay.example",
      hostId,
      bestOf: 1,
      signal: cancelled.signal,
      createSocket,
    }).catch((error: unknown) => error);

    expect(String(hedgedError)).toBe("Error: already cancelled");
    expect(String(raceError)).toBe("Error: already cancelled");
    expect(String(singleError)).toBe("Error: already cancelled");
    expect(socketsCreated).toBe(0);
    expect(memory.takeFallbacks()).toBe(0);
  });
});
