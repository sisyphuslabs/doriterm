import { afterAll, expect, test } from "bun:test";
import { RelayCloseError } from "./link.ts";
import type { SessionLink } from "./session-link.ts";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { type SessionRefusal, Uplink } from "./uplink.ts";
import { decodeMux, encodeOpen, MuxType } from "./wire/index.ts";

/** Every frame the host sent, in order, and a wait for the first one matching a line. */
const fromHost: string[] = [];
const heard = new Map<string, () => void>();
const until = (line: string): Promise<void> =>
  fromHost.includes(line) ? Promise.resolve() : new Promise((resolve) => heard.set(line, resolve));
const record = (line: string): void => {
  fromHost.push(line);
  heard.get(line)?.();
};

const answered = Promise.withResolvers<(bytes: Uint8Array) => void>();
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
  websocket: {
    open: (ws) => {
      ws.send(new Uint8Array(32));
    },
    message: (ws, message) => {
      if (typeof message === "string") return;
      if (message.byteLength === 96) return answered.resolve((bytes) => ws.send(bytes));
      const frame = decodeMux(message);
      if (frame.type === MuxType.Data) record(`data ${frame.sessionId}`);
      if (frame.type === MuxType.Close) record(`close ${frame.sessionId} ${frame.code}`);
    },
  },
});
afterAll(() => relay.stop(true));

test("at 32 active a device closes the newest mesh line with 4429 before its first DATA; a peer never takes a device's place", async () => {
  const opened = new Map<number, PromiseWithResolvers<SessionLink>>();
  const sessionFor = (id: number) => opened.get(id) ?? opened.set(id, Promise.withResolvers()).get(id);
  const refused: SessionRefusal[] = [];
  const evicted: number[] = [];
  const uplink = await Uplink.start({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    signer: ed25519Signer(generateSigningKey()),
    credit: false,
    onSession: (session) => sessionFor(session.sessionId)?.resolve(session),
    onRefused: (refusal) => refused.push(refusal),
    onEvicted: (sessionId) => evicted.push(sessionId),
  });
  try {
    const send = await answered.promise;
    /** Opens session `id`, classifies it as the handshake would, and has the host answer it. */
    const answer = async (id: number, sessionClass: "device" | "peer"): Promise<SessionLink> => {
      send(encodeOpen(id));
      const session = await sessionFor(id)?.promise;
      if (session === undefined) throw new Error(`session ${id} was not opened`);
      session.classify(sessionClass);
      await session.send(new Uint8Array([1]));
      await until(`data ${id}`);
      return session;
    };
    for (let id = 1; id <= 4; id++) await answer(id, "device"); // oxlint-disable-line no-await-in-loop -- under the pending cap
    for (let id = 5; id <= 32; id++) await answer(id, "peer"); // oxlint-disable-line no-await-in-loop -- under the pending cap
    expect(uplink.sessionCounts()).toEqual({ devices: 4, peers: 28, other: 0 });

    const newest = await sessionFor(32)?.promise;
    const newestClosed = new Promise<Error | undefined>((resolve) => newest?.onClose(resolve));
    await answer(33, "device");
    expect(fromHost.slice(-2)).toEqual(["close 32 4429", "data 33"]);
    expect(await newestClosed).toBeInstanceOf(RelayCloseError);
    expect(uplink.sessionCounts()).toEqual({ devices: 5, peers: 27, other: 0 });

    send(encodeOpen(34));
    const peer = await sessionFor(34)?.promise;
    peer?.classify("peer");
    await expect(peer?.send(new Uint8Array([1]))).rejects.toBeInstanceOf(RelayCloseError);
    await until("close 34 4429");
    expect(uplink.sessionCounts()).toEqual({ devices: 5, peers: 27, other: 0 });
    expect({ evicted, refused }).toEqual({ evicted: [32], refused: [{ sessionId: 34, reason: "active_cap" }] });
  } finally {
    uplink.stop();
  }
}, 20_000);
