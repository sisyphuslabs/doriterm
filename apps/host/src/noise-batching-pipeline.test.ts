import { describe, expect, test } from "bun:test";
import {
  generateHostIdentity,
  generateX25519,
  MAX_BATCH_BYTES,
  MAX_BATCH_PLAINTEXT,
  MAX_PLAINTEXT,
  rawStaticKey,
  secureLink,
  type ByteLink,
} from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { encodeFrame, FrameDecoder, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { ACK_INTERVAL_BYTES, decodeMux, MuxType, SessionLink } from "@doriface/relay-client";
import { HeldLink, pipe } from "./connect/pipe.ts";
import { COALESCE_WINDOW_MS, OutputCoalescer } from "./output-coalescer.ts";

interface FakeTimer {
  readonly id: number;
  readonly fireAt: number;
  readonly callback: () => void;
  cancelled: boolean;
}

class VirtualClock {
  nowMs = 0;
  readonly timers: FakeTimer[] = [];
  #nextId = 1;

  readonly now = (): number => this.nowMs;

  readonly schedule = (callback: () => void, delayMs: number): FakeTimer => {
    const timer: FakeTimer = {
      id: this.#nextId++,
      fireAt: this.nowMs + Math.max(0, delayMs),
      callback,
      cancelled: false,
    };
    this.timers.push(timer);
    return timer;
  };

  readonly cancel = (timer: FakeTimer): void => {
    timer.cancelled = true;
  };

  activeTimers(): number {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }

  async advance(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    const step = async (): Promise<void> => {
      const next = this.timers
        .filter((timer) => !timer.cancelled && timer.fireAt <= target)
        .toSorted((a, b) => a.fireAt - b.fireAt || a.id - b.id)[0];
      if (next === undefined) return;
      next.cancelled = true;
      this.nowMs = next.fireAt;
      next.callback();
      await Promise.resolve();
      await Promise.resolve();
      return step();
    };
    await step();
    this.nowMs = target;
  }
}

async function runBulkPipeline(options: {
  readonly initiatorBatching: boolean;
  readonly responderBatching: boolean;
  readonly chunkCount: number;
  readonly chunkBytes: number;
}) {
  const clock = new VirtualClock();
  const hostId = await generateHostIdentity();
  const clientNoise = generateX25519();

  let uplinkDataFrames = 0;
  let maxWsMessageBytes = 0;
  let creditFrames = 0;
  let unackedAtClient = 0;
  const clientDataListeners = new Set<(bytes: Uint8Array) => void>();
  const clientCloseListeners = new Set<(error: Error | undefined) => void>();

  const sessionLink = new SessionLink(1, undefined, {
    sendFrame: (frame) => {
      const decoded = decodeMux(frame);
      if (decoded.type === MuxType.Data) {
        uplinkDataFrames += 1;
        maxWsMessageBytes = Math.max(maxWsMessageBytes, decoded.payload.byteLength);
        const payload = decoded.payload.slice();
        queueMicrotask(() => {
          for (const listener of clientDataListeners) listener(payload);
          unackedAtClient += payload.byteLength;
          if (unackedAtClient >= ACK_INTERVAL_BYTES) {
            const credit = unackedAtClient;
            unackedAtClient = 0;
            creditFrames += 1;
            sessionLink.credited(credit);
          }
        });
      }
      return true;
    },
    release: () => undefined,
    answer: () => true,
  });
  sessionLink.credited(0);

  const clientWire: ByteLink = {
    send: (bytes) => sessionLink.deliver(bytes.slice()),
    onData: (listener) => {
      clientDataListeners.add(listener);
      return () => clientDataListeners.delete(listener);
    },
    onClose: (listener) => {
      clientCloseListeners.add(listener);
      return () => clientCloseListeners.delete(listener);
    },
    close: () => sessionLink.ended(1000),
  };

  const hostWire: ByteLink = {
    send: (bytes) => {
      void sessionLink.send(bytes);
    },
    onData: (listener) =>
      sessionLink.onData((bytes) => {
        listener(bytes);
      }),
    onClose: (listener) => sessionLink.onClose(listener),
    close: (code, reason) => sessionLink.close(code, reason),
  };

  const [clientSession, hostSession] = await Promise.all([
    secureLink(clientWire, {
      role: "initiator",
      hostId: hostId.hostId,
      staticKey: rawStaticKey(clientNoise),
      remoteStatic: hostId.noise.publicKey,
      recordBatching: options.initiatorBatching,
    }),
    secureLink(hostWire, {
      role: "responder",
      hostId: hostId.hostId,
      staticKey: rawStaticKey(hostId.noise),
      authorize: () => ({ accept: true }),
      recordBatching: options.responderBatching,
    }),
  ]);

  // Reset counters after handshake message 2 so we only measure transport traffic.
  uplinkDataFrames = 0;
  maxWsMessageBytes = 0;
  creditFrames = 0;

  const decoder = new FrameDecoder();
  const decoded: Uint8Array[] = [];
  const expectedFrames = Array.from({ length: options.chunkCount }, (_, i) => {
    const payload = new Uint8Array(options.chunkBytes);
    for (let j = 0; j < payload.byteLength; j++) payload[j] = (i * 31 + j) & 0xff;
    return payload;
  });
  const allDecoded = Promise.withResolvers<void>();
  clientSession.onData((plaintext) => {
    for (const frame of decoder.push(plaintext)) {
      decoded.push(frame.payload);
    }
    if (decoded.length === options.chunkCount) allDecoded.resolve();
  });

  // Match gateway.ts: MAX_BATCH_PLAINTEXT when negotiated, MAX_PLAINTEXT when un-negotiated.
  const maxBytes = hostSession.recordBatching ? MAX_BATCH_PLAINTEXT : MAX_PLAINTEXT;
  const coalescer = new OutputCoalescer(
    (bytes) => {
      hostSession.send(bytes);
    },
    { maxBytes, now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
  );

  await expectedFrames.reduce(
    (chain, payload) =>
      chain.then(() => {
        clock.nowMs += 0.005;
        return coalescer.push(encodeFrame(RPC_CHANNEL, FrameKind.Data, payload));
      }),
    Promise.resolve(),
  );
  await clock.advance(COALESCE_WINDOW_MS);
  await coalescer.flush();
  await allDecoded.promise;

  // Verify 100% byte-for-byte fidelity across every decoded frame.
  expect(decoded).toHaveLength(options.chunkCount);
  for (const [index, expected] of expectedFrames.entries()) {
    expect(decoded[index]).toEqual(expected);
  }
  expect(decoder.bufferedBytes).toBe(0);
  expect(clock.activeTimers()).toBe(0);

  const result = {
    negotiated: hostSession.recordBatching && clientSession.recordBatching,
    uplinkDataFrames,
    maxWsMessageBytes,
    creditFrames,
    hostRecordsSent: hostSession.counters.sent,
    clientRecordsReceived: clientSession.counters.received,
  };
  clientSession.close();
  hostSession.close();
  return result;
}

describe("PR 5B host -> relay -> client Noise-record batching pipeline", () => {
  test("cuts WebSocket frames by >= 80% vs PR 5A single-record baseline (>= 99% vs raw) on a 2 MiB burst", async () => {
    const baseline = await runBulkPipeline({
      initiatorBatching: false,
      responderBatching: true,
      chunkCount: 2_000,
      chunkBytes: 1_024,
    });
    const batched = await runBulkPipeline({
      initiatorBatching: true,
      responderBatching: true,
      chunkCount: 2_000,
      chunkBytes: 1_024,
    });

    expect(baseline.negotiated).toBe(false);
    expect(batched.negotiated).toBe(true);

    // Baseline PR 5A sends 33 WS frames (1 leading-edge + 31 full 64 KiB + 1 tail).
    expect(baseline.uplinkDataFrames).toBeGreaterThanOrEqual(32);
    // Negotiated PR 5B packs 8 Noise records per 512 KiB WS frame -> <= 6 WS frames!
    expect(batched.uplinkDataFrames).toBeLessThanOrEqual(6);
    expect(batched.maxWsMessageBytes).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    expect(1 - batched.uplinkDataFrames / baseline.uplinkDataFrames).toBeGreaterThanOrEqual(0.8);
    expect(1 - batched.uplinkDataFrames / 2_000).toBeGreaterThanOrEqual(0.99);
    // Exact Noise record count preserved on both sides.
    expect(batched.hostRecordsSent).toBe(batched.clientRecordsReceived);
  });

  test("connect/pipe backpressure holds remaining records of a multi-record batch until stdout drains", async () => {
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();
    const [clientEnd, hostEnd] = memoryLinkPair();
    const fakeWsLink = {
      send: (bytes: Uint8Array) => clientEnd.send(bytes),
      drained: () => Promise.resolve(),
      onData: (listener: (bytes: Uint8Array) => Promise<void> | undefined) =>
        clientEnd.onData((bytes) => {
          void listener(bytes);
        }),
      onClose: (listener: (error: Error | undefined) => void) => clientEnd.onClose(listener),
      close: () => clientEnd.close(),
    };
    const held = new HeldLink(fakeWsLink as never);
    const [client, server] = await Promise.all([
      secureLink(held, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
        recordBatching: true,
      }),
      secureLink(hostEnd, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
        recordBatching: true,
      }),
    ]);

    const drained = Promise.withResolvers<void>();
    const allReceived = Promise.withResolvers<void>();
    let full = true;
    const chunks: Uint8Array[] = [];
    let written = 0;
    const total = 4 * MAX_PLAINTEXT;

    const stdinDone = Promise.withResolvers<void>();
    const input: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            await stdinDone.promise;
            return { done: true, value: undefined };
          },
        };
      },
    };

    const done = pipe({
      secure: client,
      held,
      link: fakeWsLink as never,
      input,
      output: {
        write(bytes: Uint8Array): boolean {
          chunks.push(bytes.slice());
          written += bytes.byteLength;
          if (written >= total) allReceived.resolve();
          return !full;
        },
        drained: () => (full ? drained.promise : Promise.resolve()),
      },
    });

    // Send 4 Noise records packed into ONE single batched WS message!
    const payload = crypto.getRandomValues(new Uint8Array(total));
    server.send(payload);
    await Promise.resolve();
    await Promise.resolve();

    // Only the first record (<= MAX_PLAINTEXT) was written while stdout was full!
    expect(written).toBe(MAX_PLAINTEXT);

    // Once stdout drains, all 4 records arrive byte-for-byte in exact order.
    full = false;
    drained.resolve();
    await allReceived.promise;
    const combined = new Uint8Array(written);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    expect(combined).toEqual(payload);

    stdinDone.resolve();
    await done;
    server.close();
  });
});
