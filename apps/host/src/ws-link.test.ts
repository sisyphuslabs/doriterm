import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { WsByteLink } from "./e2ee/links.ts";
import { rawWsClient, serveWsLinks } from "./testing/ws-harness.ts";

const MIB = 1024 * 1024;

/**
 * The most a loopback connection's kernel buffers can hold while its reader is paused: the send buffer's ceiling plus
 * the receive buffer's. Linux says so in the third field of tcp_wmem and tcp_rmem (a box may start both large, so no
 * fixed size backs a sender up everywhere); a Mac caps each buffer at kern.ipc.maxsockbuf, 8 MiB.
 */
function socketBuffersCeiling(): number {
  if (process.platform !== "linux") return 16 * MIB;
  return linuxCeiling("tcp_wmem") + linuxCeiling("tcp_rmem");
}

/** The largest size Linux lets one TCP buffer grow to: the third field of /proc/sys/net/ipv4/`name`. */
const linuxCeiling = (name: string): number =>
  Number(readFileSync(`/proc/sys/net/ipv4/${name}`, "utf8").trim().split(/\s+/)[2]);

/** More than the kernel can take from a sender whose peer is paused: at least 4 MiB always waits in Bun's own buffer. */
const FILL = new Uint8Array(socketBuffersCeiling() + 4 * MIB);
/** Bun's own buffer must hold all of FILL rather than drop it (its default is 16 MiB). */
const BUFFER_LIMIT = FILL.byteLength * 2;

/** Whether `promise` is still pending once the event loop has turned. */
async function isPending(promise: Promise<unknown>): Promise<boolean> {
  const turn = new Promise<"pending">((resolve) => setImmediate(() => resolve("pending")));
  return (await Promise.race([promise.then(() => "settled"), turn])) === "pending";
}

/**
 * Writes 256 KiB at a time, one event-loop turn apart, until `stop` holds or `writes` are used up (64 MiB), so the
 * socket buffers fill and Bun drops a write however large the platform's buffers are.
 */
async function writeUntil(wire: WsByteLink<undefined>, stop: () => boolean, writes: number): Promise<void> {
  if (stop() || writes === 0) return;
  wire.send(new Uint8Array(256 * 1024));
  await new Promise((resolve) => setImmediate(resolve));
  return writeUntil(wire, stop, writes - 1);
}

/** The server's frames (unmasked) in `bytes`: opcode and payload of each complete frame. */
function serverFrames(bytes: Uint8Array): { readonly opcode: number; readonly payload: Uint8Array }[] {
  const frames: { readonly opcode: number; readonly payload: Uint8Array }[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 2 <= bytes.byteLength) {
    const opcode = view.getUint8(at) & 0x0f;
    const short = view.getUint8(at + 1) & 0x7f;
    const headerLength = short === 126 ? 4 : short === 127 ? 10 : 2;
    if (at + headerLength > bytes.byteLength) break;
    const length = short === 126 ? view.getUint16(at + 2) : short === 127 ? Number(view.getBigUint64(at + 2)) : short;
    if (at + headerLength + length > bytes.byteLength) break;
    frames.push({ opcode, payload: bytes.subarray(at + headerLength, at + headerLength + length) });
    at += headerLength + length;
  }
  return frames;
}

describe("WsLink over a real socket", () => {
  test("a socket whose reads the host holds back is not closed as idle", async () => {
    const server = serveWsLinks({ keepaliveIdleMs: 150 });
    try {
      const linked = server.nextLink();
      const client = await rawWsClient(server.port);
      const link = await linked;
      const held = Promise.withResolvers<void>();
      link.onData(() => held.promise);
      let closed = false;
      link.onClose(() => {
        closed = true;
      });
      // One write, so the second message is queued behind the held first one at once, however loaded the box is: the
      // reads are held back from the start, not from whenever a second write happens to arrive.
      client.sendBinaries([Uint8Array.of(1), Uint8Array.of(2)]);
      // Time is the behaviour here: three idle deadlines pass while the host holds its reads back.
      await Bun.sleep(450);
      expect(closed).toBe(false);
      held.resolve();
      client.socket.destroy();
    } finally {
      await server.stop();
    }
  });

  test("flushed() stays pending while the peer is not reading and settles after the drain", async () => {
    const server = serveWsLinks({ backpressureLimit: BUFFER_LIMIT });
    try {
      const linked = server.nextLink();
      const client = await rawWsClient(server.port);
      const wire = new WsByteLink(await linked);
      client.socket.pause();
      wire.send(FILL);
      wire.send(Uint8Array.of(1));
      expect(await isPending(wire.flushed())).toBe(true);
      client.socket.resume();
      await wire.flushed();
      client.socket.destroy();
    } finally {
      await server.stop();
    }
  });

  test("pings that arrive while the socket is backpressured queue no pongs", async () => {
    const server = serveWsLinks({ keepaliveIdleMs: 60_000, backpressureLimit: BUFFER_LIMIT });
    try {
      const linked = server.nextLink();
      const client = await rawWsClient(server.port);
      const link = await linked;
      const reached = Promise.withResolvers<void>();
      link.onData(() => reached.resolve());
      client.socket.pause();
      const backlog = link.send(FILL);
      for (let ping = 0; ping < 20; ping++) client.sendText("ping");
      client.sendBinary(Uint8Array.of(9));
      await reached.promise;
      client.socket.resume();
      await backlog;
      const marker = Uint8Array.of(7, 7, 7);
      // The marker's frame is the last the server sends: look only at the newest bytes, not every byte received again
      // on each read (the backlog drained before it is far larger than any socket buffer).
      const markerFrame = Uint8Array.of(0x82, marker.byteLength, ...marker).toHex();
      let tail = "";
      const seen = Promise.withResolvers<void>();
      client.socket.on("data", (chunk: Buffer) => {
        tail = (tail + chunk.toString("hex")).slice(-markerFrame.length * 2);
        if (tail.endsWith(markerFrame)) seen.resolve();
      });
      await link.send(marker);
      await seen.promise;
      const pongs = serverFrames(client.received()).filter((frame) => frame.opcode === 0x1);
      expect(pongs.length).toBeLessThanOrEqual(1);
      client.socket.destroy();
    } finally {
      await server.stop();
    }
  });

  test("a write the socket drops closes the link without an unhandled rejection", async () => {
    const server = serveWsLinks({ backpressureLimit: 64 * 1024 });
    try {
      const linked = server.nextLink();
      const client = await rawWsClient(server.port);
      const link = await linked;
      const wire = new WsByteLink(link);
      let closed = false;
      link.onClose(() => {
        closed = true;
      });
      client.socket.pause();
      await writeUntil(wire, () => closed, 256);
      expect(closed).toBe(true);
      await new Promise((resolve) => setImmediate(resolve));
      client.socket.destroy();
    } finally {
      await server.stop();
    }
  });
});
