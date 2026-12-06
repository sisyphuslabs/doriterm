import { describe, expect, test } from "bun:test";
import { encodeFrame, FrameDecoder, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { generateHostIdentity, generateX25519, MAX_PLAINTEXT, rawStaticKey, secureLink } from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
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

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

describe("OutputCoalescer", () => {
  test("flushes idle and interactive writes synchronously with 0 ms delay", async () => {
    const clock = new VirtualClock();
    const emitted: { readonly at: number; readonly bytes: Uint8Array }[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push({ at: clock.now(), bytes: bytes.slice() });
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const first = Uint8Array.of(0x61);
    // Handler runs synchronously inside push() before the returned promise even yields.
    const firstPush = coalescer.push(first);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual({ at: 0, bytes: first });
    expect(clock.activeTimers()).toBe(0);
    await firstPush;

    // A second keystroke after >= 16 ms also flushes immediately with 0 ms delay.
    await clock.advance(COALESCE_WINDOW_MS);
    const second = Uint8Array.of(0x62);
    const secondPush = coalescer.push(second);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toEqual({ at: COALESCE_WINDOW_MS, bytes: second });
    expect(clock.activeTimers()).toBe(0);
    await secondPush;
  });

  test("coalesces a burst of 100 small 500-byte writes within 16 ms into 2 frames byte-for-byte", async () => {
    const clock = new VirtualClock();
    const emitted: Uint8Array[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push(bytes.slice());
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const inputs = Array.from({ length: 100 }, (_, index) => new Uint8Array(500).fill(index % 251));
    await inputs.reduce(
      (chain, chunk) =>
        chain.then(() => {
          clock.nowMs += 0.1;
          return coalescer.push(chunk);
        }),
      Promise.resolve(),
    );

    // Leading-edge chunk went immediately; remaining 99 chunks (49 500 B <= MAX_PLAINTEXT) wait for the 16 ms tick.
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.byteLength).toBe(500);
    expect(coalescer.bufferedBytes).toBe(99 * 500);
    expect(clock.activeTimers()).toBe(1);

    await clock.advance(COALESCE_WINDOW_MS);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.byteLength).toBe(99 * 500);
    expect(emitted.every((chunk) => chunk.byteLength <= MAX_PLAINTEXT)).toBe(true);
    expect(coalescer.bufferedBytes).toBe(0);
    expect(clock.activeTimers()).toBe(0);
    expect(concat(emitted)).toEqual(concat(inputs));
  });

  test("flushes full MAX_PLAINTEXT frames immediately during sustained bursts and drains tail on timer", async () => {
    const clock = new VirtualClock();
    const emitted: Uint8Array[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push(bytes.slice());
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    // 200 x 1 000 B = 200 000 B in 2 ms: 1 leading-edge (1 000 B) + 3 full 65 519 B frames + 2 443 B tail.
    const inputs = Array.from({ length: 200 }, (_, index) => new Uint8Array(1_000).fill((index * 7) % 256));
    await inputs.reduce(
      (chain, chunk) =>
        chain.then(() => {
          clock.nowMs += 0.01;
          return coalescer.push(chunk);
        }),
      Promise.resolve(),
    );

    expect(emitted.map((chunk) => chunk.byteLength)).toEqual([1_000, MAX_PLAINTEXT, MAX_PLAINTEXT, MAX_PLAINTEXT]);
    expect(coalescer.bufferedBytes).toBe(200_000 - 1_000 - 3 * MAX_PLAINTEXT);

    await clock.advance(COALESCE_WINDOW_MS);
    expect(emitted).toHaveLength(5);
    expect(emitted.every((chunk) => chunk.byteLength <= MAX_PLAINTEXT)).toBe(true);
    expect(concat(emitted)).toEqual(concat(inputs));
    expect(clock.activeTimers()).toBe(0);
  });

  test("preserves exact FrameDecoder and Noise E2EE + RecordRing semantics across coalesced frames", async () => {
    const clock = new VirtualClock();
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();
    const [clientEnd, hostEnd] = memoryLinkPair();
    let encryptedHostRecords = 0;
    const countedHostWire = {
      send(bytes: Uint8Array): void {
        encryptedHostRecords += 1;
        hostEnd.send(bytes);
      },
      onData: (listener: (bytes: Uint8Array) => void) => hostEnd.onData(listener),
      onClose: (listener: (error: Error | undefined) => void) => hostEnd.onClose(listener),
      close: (code?: number, reason?: string) => hostEnd.close(code, reason),
    };
    const [clientSession, hostSession] = await Promise.all([
      secureLink(clientEnd, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
      }),
      secureLink(countedHostWire, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
      }),
    ]);
    // Reset counter after handshake message 2 so we only count transport records.
    encryptedHostRecords = 0;

    const decoder = new FrameDecoder();
    const decoded: { readonly channel: number; readonly kind: number; readonly text: string }[] = [];
    const allDecoded = Promise.withResolvers<void>();
    const expected = Array.from({ length: 100 }, (_, index) => `line-${index}-${"x".repeat(450)}`);
    clientSession.onData((plaintext) => {
      for (const frame of decoder.push(plaintext)) {
        decoded.push({
          channel: frame.channel,
          kind: frame.kind,
          text: new TextDecoder().decode(frame.payload),
        });
      }
      if (decoded.length === expected.length) allDecoded.resolve();
    });

    const coalescer = new OutputCoalescer(
      (bytes) => {
        hostSession.send(bytes);
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    await expected.reduce(
      (chain, line) =>
        chain.then(() => {
          clock.nowMs += 0.1;
          return coalescer.push(encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(line)));
        }),
      Promise.resolve(),
    );
    await coalescer.flush();
    await allDecoded.promise;

    expect(encryptedHostRecords).toBe(2);
    expect(hostSession.counters.sent).toBe(2);
    expect(clientSession.counters.received).toBe(2);
    expect(decoded.map((frame) => frame.text)).toEqual(expected);
    clientSession.close();
    hostSession.close();
  });

  test("flushes all pending tail bytes before EOF and clears timers cleanly on destroy", async () => {
    const clock = new VirtualClock();
    const emitted: Uint8Array[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push(bytes.slice());
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    await coalescer.push(Uint8Array.of(1, 2));
    clock.nowMs += 1;
    await coalescer.push(Uint8Array.of(3, 4));
    await coalescer.push(Uint8Array.of(5, 6));
    expect(clock.activeTimers()).toBe(1);
    expect(emitted).toHaveLength(1);

    await coalescer.flush();
    expect(clock.activeTimers()).toBe(0);
    expect(emitted).toEqual([Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5, 6)]);

    // Buffered bytes after a flush are dropped cleanly with zero leaked timers on destroy().
    clock.nowMs += 1;
    await coalescer.push(Uint8Array.of(7, 8));
    expect(clock.activeTimers()).toBe(1);
    coalescer.destroy();
    expect(clock.activeTimers()).toBe(0);
    expect(coalescer.bufferedBytes).toBe(0);
    await clock.advance(100);
    expect(emitted).toEqual([Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5, 6)]);
  });

  test("serializes async handler delivery under backpressure without reordering", async () => {
    const clock = new VirtualClock();
    let active = 0;
    let maxActive = 0;
    const emitted: number[][] = [];
    let hold = Promise.withResolvers<void>();
    let shouldHold = false;

    const coalescer = new OutputCoalescer(
      async (bytes) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        emitted.push([...bytes]);
        if (shouldHold) {
          shouldHold = false;
          await hold.promise;
        }
        active -= 1;
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    await coalescer.push(Uint8Array.of(1));
    clock.nowMs += 1;
    await coalescer.push(Uint8Array.of(2));
    shouldHold = true;
    // Timer triggers an async delivery that holds backpressure.
    await clock.advance(COALESCE_WINDOW_MS);
    expect(emitted).toEqual([[1], [2]]);

    // A push arriving while timer delivery is in flight waits instead of overlapping.
    clock.nowMs += 1;
    const thirdPush = coalescer.push(Uint8Array.of(3));
    await Promise.resolve();
    expect(maxActive).toBe(1);
    expect(emitted).toEqual([[1], [2]]);

    hold.resolve();
    await thirdPush;
    await coalescer.flush();
    expect(maxActive).toBe(1);
    expect(emitted).toEqual([[1], [2], [3]]);
  });
});
