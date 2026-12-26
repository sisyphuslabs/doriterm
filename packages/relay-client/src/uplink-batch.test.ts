import { describe, expect, test } from "bun:test";
import { LinkClosedError } from "./link.ts";
import type { SessionLink } from "./session-link.ts";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { systemWakeClock } from "./wake-watch.ts";
import { Uplink, type UplinkOptions } from "./uplink.ts";
import {
  CloseCode,
  decodeBatch,
  decodeMux,
  encodeBatch,
  encodeData,
  encodeClose,
  PONG,
  encodeOpen,
  MUX_HEADER_BYTES,
  muxHeader,
  MuxType,
} from "./wire/index.ts";

/** An open relay socket driven by the test: `relay` delivers a binary message, `sent` records the host's. */
class ScriptedSocket extends EventTarget {
  readyState = 1;
  binaryType = "arraybuffer";
  closed: { code: number; reason: string } | undefined;
  readonly sent: unknown[] = [];
  readonly url: string;

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  relay(message: Uint8Array<ArrayBuffer>): void {
    this.dispatchEvent(new MessageEvent("message", { data: message.slice().buffer }));
  }

  close(code: number, reason: string): void {
    this.readyState = 3;
    this.closed = { code, reason };
  }

  /** Mux frames the host sent after its challenge answer (the first binary message). */
  messages(): Uint8Array[] {
    return this.sent.filter((data) => data instanceof Uint8Array).slice(1);
  }
}

interface Started {
  readonly uplink: Uplink;
  readonly socket: ScriptedSocket;
  readonly redial: Promise<ScriptedSocket>;
  readonly sessions: SessionLink[];
}

async function start(options: Partial<UplinkOptions>): Promise<Started> {
  const sockets: ScriptedSocket[] = [];
  const redial = Promise.withResolvers<ScriptedSocket>();
  const sessions: SessionLink[] = [];
  const answered = Promise.withResolvers<void>();
  const uplink = await Uplink.start({
    relayUrl: "https://relay.example",
    signer: ed25519Signer(generateSigningKey()),
    onState: (state) => (state.state === "answered" ? answered.resolve() : undefined),
    createSocket: (url) => {
      const socket = new ScriptedSocket(url);
      sockets.push(socket);
      if (sockets.length === 2) redial.resolve(socket);
      return socket as unknown as WebSocket;
    },
    pingIntervalMs: 3_600_000,
    silenceMs: 3_600_000,
    ...options,
    onSession: (session) => {
      sessions.push(session);
      options.onSession?.(session);
    },
  });
  const [socket] = sockets;
  if (socket === undefined) throw new Error("the uplink dialed no socket");
  socket.relay(new Uint8Array(32));
  await answered.promise;
  return { uplink, socket, sessions, redial: redial.promise };
}

async function sendOnFive({ socket, sessions }: Started): Promise<void> {
  for (let id = 1; id <= 5; id += 1) socket.relay(encodeOpen(id));
  await Promise.all(sessions.map((session) => session.send(new Uint8Array([session.sessionId]))));
}

const fiveData = [1, 2, 3, 4, 5].map((id) => encodeData(id, new Uint8Array([id])));

describe("uplink BATCH (contract v1.13)", () => {
  test("a BATCH from the relay delivers every inner frame in order, through the usual session handling", async () => {
    const got = new Map<number, number[]>();
    let delivered = 0;
    const allDelivered = Promise.withResolvers<void>();
    const started = await start({
      batch: true,
      onSession: (session) =>
        void session.onData((bytes) => {
          got.set(session.sessionId, [...(got.get(session.sessionId) ?? []), ...bytes]);
          delivered += 1;
          if (delivered === 3) allDelivered.resolve();
        }),
    });
    started.socket.relay(
      encodeBatch([
        encodeOpen(1),
        encodeOpen(2),
        encodeData(1, new Uint8Array([1])),
        encodeData(2, new Uint8Array([2])),
        encodeData(1, new Uint8Array([3])),
      ]),
    );
    expect(started.sessions.map((session) => session.sessionId)).toEqual([1, 2]);
    await allDelivered.promise;
    expect(got).toEqual(
      new Map([
        [1, [1, 3]],
        [2, [2]],
      ]),
    );
    expect(started.socket.closed).toBeUndefined();
    started.uplink.stop();
  });

  test("a malformed BATCH closes the uplink and delivers none of its frames", async () => {
    const started = await start({ batch: true });
    const open = encodeOpen(1);
    const nested = encodeBatch([open]);
    const bad = muxHeader(MuxType.Batch, 0, 8 + open.byteLength + nested.byteLength);
    const view = new DataView(bad.buffer);
    view.setUint32(MUX_HEADER_BYTES, open.byteLength, true);
    bad.set(open, MUX_HEADER_BYTES + 4);
    view.setUint32(MUX_HEADER_BYTES + 4 + open.byteLength, nested.byteLength, true);
    bad.set(nested, MUX_HEADER_BYTES + 8 + open.byteLength);
    started.socket.relay(bad);
    expect(started.socket.closed?.reason).toBe("a BATCH cannot carry a BATCH");
    expect(started.sessions).toEqual([]);
    started.uplink.stop();
  });

  test("with batch on, the uplink dials ?batch=1, sends 5 sessions' DATA as one message and a lone frame bare", async () => {
    const started = await start({ batch: true });
    expect(new URL(started.socket.url).searchParams.get("batch")).toBe("1");
    await sendOnFive(started);
    const [batch, ...rest] = started.socket.messages();
    expect(rest).toEqual([]);
    expect(decodeMux(batch ?? new Uint8Array()).type).toBe(MuxType.Batch);
    expect(decodeBatch((batch ?? new Uint8Array()).subarray(MUX_HEADER_BYTES))).toEqual(fiveData);
    await started.sessions[2]?.send(new Uint8Array([9]));
    expect(started.socket.messages().slice(1)).toEqual([encodeData(3, new Uint8Array([9]))]);
    started.uplink.stop();
  });

  test("by default the uplink neither dials ?batch=1 nor sends a BATCH, and refuses one from the relay", async () => {
    const started = await start({});
    expect(new URL(started.socket.url).searchParams.has("batch")).toBe(false);
    await sendOnFive(started);
    expect(started.socket.messages()).toEqual(fiveData);
    started.socket.relay(encodeBatch([encodeData(1, new Uint8Array([1]))]));
    expect(started.socket.closed).toEqual({
      code: CloseCode.RelayProtocolError,
      reason: "BATCH on an uplink that did not dial ?batch=1",
    });
    started.uplink.stop();
  });

  test("stopping sends the frames still queued before the close", async () => {
    const started = await start({ batch: true });
    started.socket.relay(encodeOpen(1));
    const sent = started.sessions[0]?.send(new Uint8Array([1]));
    started.uplink.stop();
    await sent;
    expect(started.socket.messages()).toEqual([encodeData(1, new Uint8Array([1]))]);
    expect(started.socket.closed?.code).toBe(CloseCode.Normal);
  });

  // A batch holds a frame after its send() promised to carry it; a socket that stops being
  // able to deliver before the flush must fail the send instead of losing it silently.
  test("a socket entering CLOSING before the batch flush rejects the send instead of resolving", async () => {
    const started = await start({ batch: true }); // windowMs 0: the flush is the push's microtask
    started.socket.relay(encodeOpen(1));
    const sent = started.sessions[0]?.send(new Uint8Array([1]));
    started.socket.readyState = 2; // CLOSING: the flush will not reach the relay
    await expect(sent).rejects.toBeInstanceOf(LinkClosedError);
    expect(started.socket.messages()).toEqual([]);
    started.uplink.stop();
  });

  test("a socket that closes before the batch flush rejects the queued send", async () => {
    const started = await start({ batch: true });
    started.socket.relay(encodeOpen(1));
    const sent = started.sessions[0]?.send(new Uint8Array([1]));
    started.socket.readyState = 3;
    started.socket.dispatchEvent(new CloseEvent("close", { code: 1000, reason: "" }));
    await expect(sent).rejects.toBeInstanceOf(LinkClosedError);
    expect(started.socket.messages()).toEqual([]);
    started.uplink.stop();
  });

  test("with batch off, a send resolves once the socket takes the frame and refuses once it cannot", async () => {
    const started = await start({});
    started.socket.relay(encodeOpen(1));
    await started.sessions[0]?.send(new Uint8Array([1]));
    expect(started.socket.messages()).toEqual([encodeData(1, new Uint8Array([1]))]);
    started.socket.readyState = 3;
    await expect(started.sessions[0]?.send(new Uint8Array([2]))).rejects.toBeInstanceOf(LinkClosedError);
    started.uplink.stop();
  });

  test("stopping with a deferred batch window still sends the queued frame and resolves its send", async () => {
    const started = await start({ batch: true, batchWindowMs: 10 });
    started.socket.relay(encodeOpen(1));
    const sent = started.sessions[0]?.send(new Uint8Array([1]));
    started.uplink.stop();
    await sent;
    expect(started.socket.messages()).toEqual([encodeData(1, new Uint8Array([1]))]);
    expect(started.socket.closed?.code).toBe(CloseCode.Normal);
  });
});

// A stalled acceptor gets the client's first DATA but never answers. A real relay ends the pending
// session after 10 s and keeps replying to uplink pings. Replay that sequence on a monotonic clock.
async function stalledAcceptor() {
  let now = 0;
  const started = await start({ batch: true, wakeClock: { ...systemWakeClock, mono: () => now } });
  const { socket } = started;
  const timeout = (id: number, data = true, delay = 10_000, on = socket) => {
    on.relay(encodeOpen(id));
    if (data) on.relay(encodeData(id, new Uint8Array([1])));
    now += delay;
    on.dispatchEvent(new MessageEvent("message", { data: PONG }));
    on.relay(encodeBatch([encodeClose(id, CloseCode.IdleTimeout)]));
  };
  return { ...started, timeout };
}

test("a responsive relay cannot keep a silent host connected through a minute of unanswered sessions (#4095)", async () => {
  const { uplink, socket, timeout, redial } = await stalledAcceptor();
  try {
    for (let id = 1; id <= 6; id++) timeout(id);
    expect(socket.closed).toBeUndefined();
    timeout(7);
    expect(socket.closed?.code).toBe(CloseCode.IdleTimeout);
    const next = await redial;
    expect(next.url).toBe(socket.url);
    expect(next.closed).toBeUndefined();
  } finally {
    uplink.stop();
  }
});

test("a host as silent on its next connection waits twice as long before it redials again (#4095)", async () => {
  const { uplink, timeout, redial } = await stalledAcceptor();
  try {
    for (let id = 1; id <= 7; id++) timeout(id);
    const next = await redial;
    next.relay(new Uint8Array(32));
    for (let id = 1; id <= 12; id++) timeout(id, true, 10_000, next);
    expect(next.closed).toBeUndefined();
    timeout(13, true, 10_000, next);
    expect(next.closed?.code).toBe(CloseCode.IdleTimeout);
  } finally {
    uplink.stop();
  }
});

test("empty opens, early closes and isolated timeouts do not prove a host is silent", async () => {
  const { uplink, socket, timeout } = await stalledAcceptor();
  try {
    for (let id = 1; id <= 9; id++) timeout(id, false);
    for (let id = 10; id <= 26; id++) timeout(id, true, 5000);
    timeout(27);
    timeout(28, true, 70_000);
    expect(socket.closed).toBeUndefined();
  } finally {
    uplink.stop();
  }
});

test("answering resets a run of timeouts and an active session survives new ones", async () => {
  const { uplink, socket, sessions, timeout } = await stalledAcceptor();
  try {
    for (let id = 1; id <= 6; id++) timeout(id);
    socket.relay(encodeOpen(7));
    await sessions.at(-1)?.send(new Uint8Array([1]));
    socket.relay(encodeClose(7, CloseCode.Normal));
    for (let id = 8; id <= 12; id++) timeout(id);
    expect(socket.closed).toBeUndefined();
    socket.relay(encodeOpen(13));
    await sessions.at(-1)?.send(new Uint8Array([1]));
    for (let id = 14; id <= 22; id++) timeout(id);
    expect(socket.closed).toBeUndefined();
  } finally {
    uplink.stop();
  }
});
