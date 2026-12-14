import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserHostApi } from "../src/browser-host.ts";
import type { EventSource, HcEvent } from "../src/events.ts";
import { DoritermError } from "../src/errors.ts";
import { openStream } from "../src/hc-stream.ts";
import { netApi } from "../src/net.ts";
import type { Rpc } from "../src/rpc.ts";

// A core speaking hc's framed mode on a unix socket: it answers the call with `reply`, then
// runs `serve` with a way to send frames and every frame the client sent on the stream.
type Frame = { readonly channel: number; readonly kind: number; readonly payload: Uint8Array };
type Serve = (
  send: (kind: number, payload: Uint8Array) => void,
  frames: AsyncIterable<Frame>,
) => void;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fakeCore = (reply: object, serve: Serve = () => {}): string => {
  const dir = mkdtempSync(join(tmpdir(), "hc-stream-"));
  dirs.push(dir);
  const unix = join(dir, "hc.sock");
  const queue: Frame[] = [];
  let wake: (() => void) | undefined;
  const frames: AsyncIterable<Frame> = {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) yield next;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
  let buffered = new Uint8Array(0);
  let framed = false;
  let unsent = new Uint8Array(0);
  type Socket = { write: (data: Uint8Array | string) => number };
  const write = (socket: Socket, data: Uint8Array | string): void => {
    unsent = Buffer.concat([unsent, typeof data === "string" ? Buffer.from(data) : data]);
    unsent = unsent.subarray(Math.max(socket.write(unsent), 0));
  };
  Bun.listen({
    unix,
    socket: {
      drain: (socket) => write(socket, new Uint8Array(0)),
      data(socket, chunk) {
        buffered = Buffer.concat([buffered, chunk]);
        if (!framed) {
          const newline = buffered.indexOf(10);
          if (newline < 0) return;
          framed = true;
          buffered = buffered.subarray(newline + 1);
          write(socket, `${JSON.stringify({ jsonrpc: "2.0", id: 0, result: { framed: true } })}\n`);
        }
        while (buffered.length >= 9) {
          const view = new DataView(buffered.buffer, buffered.byteOffset);
          const len = view.getUint32(5, true);
          if (buffered.length < 9 + len) return;
          const frame = {
            channel: view.getUint32(0, true),
            kind: view.getUint8(4),
            payload: buffered.slice(9, 9 + len),
          };
          buffered = buffered.subarray(9 + len);
          const send = (kind: number, payload: Uint8Array) =>
            write(socket, encode(3, kind, payload));
          if (frame.channel === 0) {
            write(
              socket,
              encode(
                0,
                0,
                new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, ...reply })),
              ),
            );
            serve(send, frames);
          } else {
            queue.push(frame);
            wake?.();
          }
        }
      },
    },
  });
  return unix;
};

const encode = (channel: number, kind: number, payload: Uint8Array): Uint8Array => {
  const out = new Uint8Array(9 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, channel, true);
  view.setUint8(4, kind);
  view.setUint32(5, payload.length, true);
  out.set(payload, 9);
  return out;
};

const codeOf = (error: unknown): unknown =>
  error instanceof DoritermError ? [error.kind, error.code] : error;

const u32 = (n: number) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
};

describe("a stream channel to hc", () => {
  test("carries bytes both ways and never has more than the core's credit in flight", async () => {
    const window = 256 * 1024;
    let inFlight = 0;
    let peak = 0;
    let received = 0;
    let tookAll: (() => void) | undefined;
    const took = new Promise<void>((resolve) => (tookAll = resolve));
    const unix = fakeCore({ result: { channel: 3 } }, (send, frames) => {
      send(0, new Uint8Array(window * 2).fill(7));
      void (async () => {
        for await (const frame of frames) {
          if (frame.kind !== 0) continue;
          inFlight += frame.payload.length;
          peak = Math.max(peak, inFlight);
          received += frame.payload.length;
          inFlight -= frame.payload.length;
          send(1, u32(frame.payload.length));
          if (received >= window * 3) tookAll?.();
        }
      })();
    });
    let got = 0;
    let all: (() => void) | undefined;
    const arrived = new Promise<void>((resolve) => (all = resolve));
    const stream = await openStream(unix, "net.connect", { port: 80 }, (bytes) => {
      got += bytes.length;
      if (got >= window * 2) all?.();
    });
    await stream.write(new Uint8Array(window * 3));
    await Promise.all([arrived, took]);
    expect(got).toBe(window * 2);
    expect(received).toBe(window * 3);
    expect(peak).toBeLessThanOrEqual(window);
    stream.close();
  });

  test("a forward on a private socket comes back with its path, not a url", async () => {
    const unix = fakeCore({ result: { id: 2, socket: "/run/hc/forwards/2.sock" } });
    const forward = await netApi(() => unix, "t4").forward(3000, { socket: true, private: true });
    expect([forward.socket, forward.url, forward.port]).toEqual([
      "/run/hc/forwards/2.sock",
      undefined,
      undefined,
    ]);
    forward.close();
  });

  test("a core that predates a capability is unsupported, naming the update", async () => {
    const unix = fakeCore({
      error: { code: -32601, message: "unknown method", data: { kind: "unknown_method" } },
    });
    const error = await netApi(() => unix, undefined)
      .connect(3000)
      .catch((e: unknown) => e);
    expect(codeOf(error)).toEqual(["unsupported", "needs_hc"]);
  });
});

describe("the pane's browser", () => {
  const noEvents: EventSource = async function* () {};
  const holds =
    (holder: object): Rpc =>
    (method) =>
      Promise.resolve(
        method === "doc.get" ? { version: 1, value: { holds: { "local/tb1/p2": holder } } } : {},
      );

  test("another agent holding the pane refuses the stream before it opens", async () => {
    const unix = fakeCore({ result: { channel: 3, focused: false } });
    const browser = browserHostApi({
      rpc: holds({ kind: "agent", terminal: "t9" }),
      socket: () => unix,
      caller: "t4",
      events: noEvents,
    });
    const error = await browser.stream("box/tb1/p2", { onData: () => {} }).catch((e: unknown) => e);
    expect(codeOf(error)).toEqual(["wrong_state", "held"]);
  });

  test("an agent never gets a pane a person keeps focused", async () => {
    const unix = fakeCore({ result: { channel: 3, focused: true } });
    const browser = browserHostApi({
      rpc: holds({ kind: "agent", terminal: "t4" }),
      socket: () => unix,
      caller: "t4",
      events: noEvents,
    });
    const error = await browser
      .stream("box/tb1/p2", { onData: () => {}, focusWaitMs: 50 })
      .catch((e: unknown) => e);
    expect(codeOf(error)).toEqual(["wrong_state", "held"]);
  });

  test("an agent goes on once the person leaves the pane", async () => {
    const unix = fakeCore({ result: { channel: 3, focused: true } });
    const events: EventSource = async function* () {
      yield {
        kind: "event",
        value: { type: "browser", data: { id: "box/tb1/p2", event: "focus", focused: false } },
      } satisfies HcEvent;
    };
    const browser = browserHostApi({
      rpc: holds({ kind: "agent", terminal: "t4" }),
      socket: () => unix,
      caller: "t4",
      events,
    });
    const stream = await browser.stream("box/tb1/p2", { onData: () => {}, focusWaitMs: 60_000 });
    expect(stream.result["channel"]).toBe(3);
    stream.close();
  });
});
