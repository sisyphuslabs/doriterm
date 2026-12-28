import { afterEach, describe, expect, jest, test } from "bun:test";
import { type ClientConnectOptions, connectRelayClient } from "./connector.ts";
import { createDialMemory } from "./dial-memory.ts";
import { FirstLink, openWithFirst } from "./first-link.ts";
import { FIRST_ANNOUNCED, FIRST_INCLUDED, FIRST_SEPARATE, type FirstMessages } from "./first-message.ts";
import { type ByteLink, RelayCloseError } from "./link.ts";
import { fromBase64Url } from "./wire/index.ts";

/**
 * How the stand-in answers a dial that carries a message: it took it, it is switched off, the host was just away, it
 * turned the dial down, or nothing.
 */
type Answer = "included" | "separate" | "held" | "refused" | "never";
interface Dial {
  readonly asked: boolean;
  /** The message in the dial itself, and those sent on its socket. */
  readonly carried: Uint8Array | undefined;
  readonly sent: Uint8Array[];
  readonly closed: Promise<void>;
}
const ANSWER = new Uint8Array([9, 9]);

function fakeRelay(answer: Answer = "included") {
  const dials: Dial[] = [];
  const pairs: boolean[] = [];
  const server = Bun.serve<{ readonly dial: Dial; readonly over: () => void }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, srv) => {
      const url = new URL(request.url);
      const offered = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((name) => name.trim());
      const carried = offered[0] === FIRST_INCLUDED ? fromBase64Url(offered[2] ?? "") : undefined;
      const { promise, resolve } = Promise.withResolvers<void>();
      const dial = { asked: url.searchParams.get("first") === "1", carried, sent: [], closed: promise };
      dials.push(dial);
      pairs.push(url.searchParams.has("pair"));
      if (carried !== undefined && answer === "never") return new Promise<Response>(() => undefined);
      if (carried !== undefined && answer === "refused") return new Response("no", { status: 400 });
      const name = answer === "included" ? FIRST_INCLUDED : FIRST_SEPARATE;
      const headers = carried === undefined ? {} : { "sec-websocket-protocol": name };
      return srv.upgrade(request, { data: { dial, over: resolve }, headers })
        ? undefined
        : new Response(null, { status: 426 });
    },
    websocket: {
      open: (ws) => {
        const { dial } = ws.data;
        if (dial.asked && answer !== "separate") ws.send(FIRST_ANNOUNCED);
        if (dial.carried === undefined || answer !== "included") return;
        ws.send(`c:${dial.carried.byteLength}`);
        ws.send(ANSWER);
      },
      message: (ws, message) => {
        if (typeof message === "string") return;
        ws.data.dial.sent.push(new Uint8Array(message));
        ws.send(ANSWER);
      },
      close: (ws) => ws.data.over(),
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, port: server.port, dials, pairs, stop: () => server.stop(true) };
}

const known = (...relays: string[]): FirstMessages & { readonly relays: Set<string> } => {
  const set = new Set(relays);
  return {
    relays: set,
    has: (relay) => set.has(relay),
    learned: (relay) => void set.add(relay),
    forget: (relay) => void set.delete(relay),
  };
};
const session = (id: number): Uint8Array => new Uint8Array([0x01, id, 0, 255]);
/** A handshake's part of the work: one message out, one answer back. */
const exchange = (
  link: ByteLink,
  message: Uint8Array,
): Promise<{ readonly link: ByteLink; readonly answer: Uint8Array }> =>
  new Promise((resolve, reject) => {
    link.onData((answer) => resolve({ link, answer }));
    link.onClose((error) => reject(error ?? new Error("closed")));
    link.send(message);
  });
const never = (): Promise<never> => Promise.reject(new Error("dialed again"));

const relays: ReturnType<typeof fakeRelay>[] = [];
const relayThat = (...args: Parameters<typeof fakeRelay>): ReturnType<typeof fakeRelay> => {
  const relay = fakeRelay(...args);
  relays.push(relay);
  return relay;
};
afterEach(async () => {
  await Promise.all(relays.splice(0).map((relay) => relay.stop()));
});
const hostId = "a".repeat(26);
const to = (url: string, firstMessages: FirstMessages): ClientConnectOptions => ({
  relayUrl: url,
  hostId,
  firstMessages,
});

describe("asking a relay whether it takes a first message with the dial", () => {
  test("an ordinary dial asks, and the relay's word is remembered while the link goes on", async () => {
    const relay = relayThat();
    const memory = known();
    const link = await connectRelayClient(to(relay.url, memory));
    expect((await exchange(link, session(1))).answer).toEqual(ANSWER);
    expect(relay.dials.map((dial) => dial.asked)).toEqual([true]);
    expect([...memory.relays]).toEqual([relay.url]);
    link.close();
  });

  test("a pairing is never asked for, nor a dial that keeps no memory of it", async () => {
    const relay = relayThat();
    const pairing = await connectRelayClient({ ...to(relay.url, known()), pairSlot: "7QK" });
    const plain = await connectRelayClient({ relayUrl: relay.url, hostId });
    expect(relay.dials.map((dial) => dial.asked)).toEqual([false, false]);
    expect(relay.pairs).toEqual([true, false]);
    pairing.close();
    plain.close();
  });
});

describe("a session's first message with the dial", () => {
  test("goes with the dial, is not sent again, and the host's credit for it is in order", async () => {
    const relay = relayThat();
    const { link, answer } = await openWithFirst(
      new FirstLink(to(relay.url, known(relay.url))),
      (on) => exchange(on, session(1)),
      never,
    );
    expect(answer).toEqual(ANSWER);
    link.send(new Uint8Array([7]));
    link.close();
    await relay.dials[0]?.closed;
    expect(relay.dials.map(({ asked, carried, sent }) => ({ asked, carried, sent }))).toEqual([
      { asked: true, carried: session(1), sent: [new Uint8Array([7])] },
    ]);
  });

  test.each([
    ["the ordinary name", undefined],
    // As Firefox and WebKit open a socket whose offer the server did not know.
    ["no name", (url: string): WebSocket => new WebSocket(url)],
  ])(
    "goes on the same socket when the relay answers with %s, and the relay is asked anew next time",
    async (_, socket) => {
      const relay = relayThat("separate");
      const memory = known(relay.url);
      const options = { ...to(relay.url, memory), ...(socket === undefined ? {} : { createSocket: socket }) };
      const { link } = await openWithFirst(new FirstLink(options), (on) => exchange(on, session(1)), never);
      expect(relay.dials.map((dial) => dial.sent)).toEqual([[session(1)]]);
      expect(memory.relays.size).toBe(0);
      link.close();
    },
  );

  test("a relay that did not hand it over, and still says that it takes them, keeps its word", async () => {
    const relay = relayThat("held");
    const memory = known(relay.url);
    const { link } = await openWithFirst(new FirstLink(to(relay.url, memory)), (on) => exchange(on, session(1)), never);
    expect(relay.dials.map((dial) => dial.sent)).toEqual([[session(1)]]);
    expect([...memory.relays]).toEqual([relay.url]);
    link.close();
  });

  test("a relay that turns the dial down gets an ordinary dial at once, with a message of its own", async () => {
    const relay = relayThat("refused");
    const memory = known(relay.url);
    let made = 0;
    const { link } = await openWithFirst(
      new FirstLink(to(relay.url, memory)),
      (on) => exchange(on, session((made += 1))),
      () => connectRelayClient(to(relay.url, memory)),
    );
    expect(relay.dials.map(({ carried, sent }) => ({ carried, sent }))).toEqual([
      { carried: session(1), sent: [] },
      { carried: undefined, sent: [session(2)] },
    ]);
    expect([...memory.relays]).toEqual([relay.url]);
    link.close();
  });

  test.each([
    ["a pairing's", new Uint8Array([0x02, 1])],
    ["typed input", new Uint8Array([0x17, 1])],
    ["one over the relay's cap", new Uint8Array(6_200).fill(1)],
  ])("%s message never travels with the dial", async (_, message) => {
    const relay = relayThat();
    const { link } = await openWithFirst(
      new FirstLink(to(relay.url, known(relay.url))),
      (on) => exchange(on, message),
      never,
    );
    expect(relay.dials.map(({ carried, sent }) => ({ carried, sent }))).toEqual([
      { carried: undefined, sent: [message] },
    ]);
    link.close();
  });

  test("a dial given up while it opens closes the link with the caller's own reason", async () => {
    const relay = relayThat("never");
    const why = new Error("the page woke");
    const abort = new AbortController();
    const link = new FirstLink({ ...to(relay.url, known(relay.url)), signal: abort.signal });
    const opened = exchange(link, session(1));
    abort.abort(why);
    expect(await opened.catch((error: unknown) => error)).toBe(why);
  });

  test("a link closed in the moment its socket opens leaves no socket behind", async () => {
    const relay = relayThat();
    const link = new FirstLink({
      ...to(relay.url, known(relay.url)),
      createSocket: (url, protocols) => {
        const ws = new WebSocket(url, [...(protocols ?? [])]);
        ws.addEventListener("open", () => queueMicrotask(() => link.close()));
        return ws;
      },
    });
    link.send(session(1));
    await link.outcome;
    await relay.dials[0]?.closed;
    expect(() => link.send(session(2))).toThrow();
  });
});

async function settle(rounds = 20): Promise<void> {
  if (rounds === 0) return;
  await Promise.resolve();
  await settle(rounds - 1);
}

/** One of a dial's sockets, driven by the test. */
class HandSocket {
  binaryType = "blob";
  readyState: number = WebSocket.CONNECTING;
  protocol = "";
  readonly sent: Uint8Array[] = [];
  closedWith: number | undefined;
  readonly #listeners = new Map<string, Set<(event: unknown) => void>>();
  readonly url: string;
  readonly offered: readonly string[];
  constructor(url: string, offered: readonly string[]) {
    this.url = url;
    this.offered = offered;
  }
  get carries(): boolean {
    return this.offered[0] === FIRST_INCLUDED;
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }
  send(data: string | Uint8Array): void {
    if (typeof data !== "string") this.sent.push(new Uint8Array(data));
  }
  close(code = 1005): void {
    this.closedWith ??= code;
    this.ends(code);
  }
  says(data: string | Uint8Array): void {
    this.#fire("message", { data: typeof data === "string" ? data : data.slice().buffer });
  }
  /** The relay let it in: it opens, and the relay's first text and the host's answer to a carried message follow. */
  async opens(): Promise<void> {
    if (this.readyState !== WebSocket.CONNECTING) return;
    this.protocol = this.carries ? FIRST_INCLUDED : "";
    this.readyState = WebSocket.OPEN;
    this.#fire("open", {});
    await settle();
    this.says("c:0");
    await settle();
    if (this.carries) this.says(ANSWER);
  }
  /** The relay opened it only to close it with `code`. */
  async refuses(code: number): Promise<void> {
    this.protocol = this.carries ? FIRST_SEPARATE : "";
    this.readyState = WebSocket.OPEN;
    this.#fire("open", {});
    await settle();
    this.ends(code);
  }
  ends(code: number): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.#fire("close", { code, reason: "" });
  }
  #fire(type: string, event: unknown): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
}

const passes = async (ms: number): Promise<void> => {
  jest.advanceTimersByTime(ms);
  await settle();
};
const socketsOf = (sockets: readonly HandSocket[]) => {
  const carrier = sockets.find((socket) => socket.carries);
  if (carrier === undefined) throw new Error("no socket carries the message");
  return { carrier, others: sockets.filter((socket) => socket !== carrier) };
};

describe("a dial of several sockets", () => {
  const RELAY = "https://relay.example";
  afterEach(() => jest.useRealTimers());
  /** A session that opens over three sockets; `remembered` is the one that won the last dial. */
  async function dial(remembered?: number) {
    jest.useFakeTimers();
    const sockets: HandSocket[] = [];
    const dialMemory = createDialMemory();
    if (remembered !== undefined) dialMemory.remember(RELAY, remembered);
    const link = new FirstLink({
      ...to(RELAY, known(RELAY)),
      bestOf: 3,
      dialMemory,
      createSocket: (url, protocols) => {
        const socket = new HandSocket(url, protocols ?? []);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
    });
    let reached: string | undefined;
    link.opening.then(
      () => (reached = "reached"),
      () => (reached = "not reached"),
    );
    const answers: number[] = [];
    let made = 0;
    const opened = openWithFirst(
      link,
      async (on) => {
        const id = (made += 1);
        const answered = await exchange(on, session(id));
        answers.push(id);
        return answered;
      },
      never,
    );
    opened.catch(() => undefined);
    await settle();
    return { link, sockets, opened, answers, reached: () => reached };
  }

  test("the socket with the message keeps the session though another opened a moment before", async () => {
    const { sockets, opened, reached } = await dial();
    const { carrier, others } = socketsOf(sockets);
    await others[0]?.opens();
    await passes(10);
    await carrier.opens();
    await settle();
    expect((await opened).answer).toEqual(ANSWER);
    expect(sockets.flatMap((socket) => socket.sent)).toEqual([]);
    expect(others.map((socket) => socket.closedWith)).toEqual([1000, undefined]);
    expect(reached()).toBe("reached");
  });

  test("one that opened clearly earlier gets a message of its own, and the first one's answer is never delivered", async () => {
    const { sockets, opened, answers } = await dial();
    const { carrier, others } = socketsOf(sockets);
    const [other] = others;
    await other?.opens();
    await passes(30);
    expect(other?.sent).toEqual([session(2)]);
    await carrier.opens();
    other?.says(ANSWER);
    await opened;
    expect(answers).toEqual([2]);
    expect(carrier.sent).toEqual([]);
    expect(carrier.readyState).toBe(WebSocket.CLOSED);
  });

  test("the last winner that fails is not opened again: the others join it, and one of them gets a message", async () => {
    const { sockets, opened } = await dial(1);
    expect(sockets.map((socket) => socket.carries)).toEqual([true]);
    sockets[0]?.ends(1006);
    await settle();
    expect(sockets.map((socket) => new URL(socket.url).port)).toEqual(["8443", "", "2053"]);
    expect(sockets.map((socket) => socket.carries)).toEqual([true, false, false]);
    await sockets[1]?.opens();
    await settle();
    expect(sockets[1]?.sent).toEqual([session(2)]);
    sockets[1]?.says(ANSWER);
    expect((await opened).answer).toEqual(ANSWER);
  });

  test("a host that is away is heard as such, and the relay counts as reached", async () => {
    const { sockets, opened, reached } = await dial();
    await Promise.all(sockets.map((socket) => socket.refuses(4404)));
    await settle();
    const failure = await opened.catch((error: unknown) => error);
    expect(failure instanceof RelayCloseError ? failure.code : failure).toBe(4404);
    expect(reached()).toBe("reached");
  });

  test("when no socket opens the relay was not reached, and nothing is dialed again", async () => {
    const { sockets, opened, reached } = await dial();
    for (const socket of sockets) socket.ends(1006);
    await settle();
    expect(String(await opened.catch((error: unknown) => error))).toContain("1006");
    expect(sockets).toHaveLength(3);
    expect(reached()).toBe("not reached");
  });

  test("a link closed while it dials says nothing about the relay", async () => {
    const { link, sockets, reached } = await dial();
    link.close();
    await settle();
    expect(sockets.every((socket) => socket.readyState === WebSocket.CLOSED)).toBe(true);
    expect(reached()).toBeUndefined();
  });

  test("a link given up as silent closes with 4408, so the host keeps the session", async () => {
    const { sockets, opened } = await dial();
    const { carrier } = socketsOf(sockets);
    await carrier.opens();
    await settle();
    const { link } = await opened;
    link.close(4408);
    expect(carrier.closedWith).toBe(4408);
  });
});
