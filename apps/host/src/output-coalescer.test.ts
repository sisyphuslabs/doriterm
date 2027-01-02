import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import {
  encodeFrame,
  encodeResize,
  FrameDecoder,
  FrameKind,
  HEADER_BYTES,
  RPC_CHANNEL,
  type Frame,
} from "@doriface/protocol";
import {
  generateHostIdentity,
  generateX25519,
  MAX_PLAINTEXT,
  rawStaticKey,
  secureLink,
  type ByteLink,
} from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { CREDIT_STEP_BYTES, decodeMux, MuxType, SessionLink } from "@doriface/relay-client";
import { COALESCE_WINDOW_MS, OutputCoalescer } from "./output-coalescer.ts";
import { VirtualClock } from "./testing/virtual-clock.ts";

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

/** Promises alive now: a pump that awaits itself keeps one for every chunk until the stream ends. */
function livePromises(): number {
  Bun.gc(true);
  return heapStats().objectTypeCounts["Promise"] ?? 0;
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

describe("Hard QA Gate 1: leading-edge 0 ms interactive responsiveness", () => {
  test.each([
    ["single ASCII keystroke", "a"],
    ["Korean IME syllable commit", "한"],
    ["Korean IME multi-syllable phrase", "한글 입력 테스트"],
    ["Vim-TUI alt-screen + cursor escape", "\x1b[?1049h\x1b[2J\x1b[1;1H~"],
    ["Ctrl-C interrupt echo", "\x03^C\r\n$ "],
  ])("%s flushes synchronously at 0 ms with zero lag and zero corruption", async (_label, payload) => {
    const clock = new VirtualClock();
    const emitted: { readonly at: number; readonly bytes: Uint8Array }[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push({ at: clock.now(), bytes: bytes.slice() });
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const encoded = new TextEncoder().encode(payload);
    const pushPromise = coalescer.push(encoded);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.at).toBe(0);
    expect(clock.activeTimers()).toBe(0);
    expect(new TextDecoder("utf-8", { fatal: true }).decode(emitted[0]?.bytes)).toBe(payload);
    await pushPromise;

    // After a 16 ms idle gap, a subsequent Ctrl-C or Korean IME echo also flushes at 0 ms.
    await clock.advance(COALESCE_WINDOW_MS);
    const nextPayload = "\x03가나다";
    const secondPush = coalescer.push(new TextEncoder().encode(nextPayload));
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.at).toBe(COALESCE_WINDOW_MS);
    expect(clock.activeTimers()).toBe(0);
    expect(new TextDecoder("utf-8", { fatal: true }).decode(emitted[1]?.bytes)).toBe(nextPayload);
    await secondPush;
  });

  test("split Korean UTF-8 multi-byte codepoints across leading-edge and burst coalesce without corruption", async () => {
    const clock = new VirtualClock();
    const emitted: Uint8Array[] = [];
    const coalescer = new OutputCoalescer(
      (bytes) => {
        emitted.push(bytes.slice());
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const text = "한글 조합 입력과 Vim 상태줄: 안녕하세요!";
    const full = new TextEncoder().encode(text);
    // Split mid-UTF-8 character (2 bytes of first 3-byte Hangul syllable on leading edge, rest in burst).
    await coalescer.push(full.subarray(0, 2));
    expect(emitted).toHaveLength(1);
    for (let offset = 2; offset < full.byteLength; offset += 2) {
      clock.nowMs += 0.2;
      // oxlint-disable-next-line no-await-in-loop -- sequential pipe reads spaced by virtual clock
      await coalescer.push(full.subarray(offset, offset + 2));
    }
    await clock.advance(COALESCE_WINDOW_MS);
    expect(emitted).toHaveLength(2);
    expect(new TextDecoder("utf-8", { fatal: true }).decode(concat(emitted))).toBe(text);
  });
});

describe("Hard QA Gate 2: heavy burst 64 KiB coalescing + 64 KiB credit end-to-end", () => {
  test("streams >2 MiB heavy burst over Noise E2EE + SessionLink (64 KiB credit) with 0 deadlocks and 0 dropped frames", async () => {
    const clock = new VirtualClock();
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();

    const ends: { host?: SessionLink; client?: SessionLink } = {};
    let creditFramesToHost = 0;
    let totalCreditedBytes = 0;
    let encryptedRecordsFromHost = 0;
    let maxRecordBytes = 0;
    let totalHostWireBytes = 0;
    let counting = false;

    const route =
      (from: "host" | "client") =>
      (frame: Uint8Array<ArrayBuffer>): "sent" => {
        const other = from === "host" ? ends.client : ends.host;
        const decoded = decodeMux(frame);
        if (decoded.type === MuxType.Data) {
          if (from === "host" && counting) {
            encryptedRecordsFromHost += 1;
            maxRecordBytes = Math.max(maxRecordBytes, decoded.payload.byteLength);
            totalHostWireBytes += decoded.payload.byteLength;
          }
          other?.deliver(decoded.payload);
        }
        if (decoded.type === MuxType.Credit) {
          if (from === "client" && counting) {
            creditFramesToHost += 1;
            totalCreditedBytes += decoded.bytes;
          }
          other?.credited(decoded.bytes);
        }
        return "sent";
      };

    const hostRelay = new SessionLink(1, undefined, {
      sendFrame: route("host"),
      release: () => {},
      answer: () => true,
    });
    const clientRelay = new SessionLink(1, undefined, {
      sendFrame: route("client"),
      release: () => {},
      answer: () => true,
    });
    Object.assign(ends, { host: hostRelay, client: clientRelay });
    hostRelay.credited(0);
    clientRelay.credited(0);

    let hostPending: Promise<void> = Promise.resolve();
    const hostWire: ByteLink = {
      send(bytes) {
        hostPending = hostRelay.send(bytes);
      },
      onData: (listener) => hostRelay.onData(listener),
      onClose: (listener) => hostRelay.onClose(listener),
      close: (code, reason) => hostRelay.close(code, reason),
    };
    const clientWire: ByteLink = {
      send(bytes) {
        void clientRelay.send(bytes);
      },
      onData: (listener) => clientRelay.onData(listener),
      onClose: (listener) => clientRelay.onClose(listener),
      close: (code, reason) => clientRelay.close(code, reason),
    };

    const [clientSession, hostSession] = await Promise.all([
      secureLink(clientWire, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
      }),
      secureLink(hostWire, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
      }),
    ]);

    counting = true;
    const totalFrames = 2_000;
    const decoder = new FrameDecoder();
    const receivedFrames: Frame[] = [];
    const allReceived = Promise.withResolvers<void>();
    clientSession.onData((plaintext) => {
      for (const frame of decoder.push(plaintext)) receivedFrames.push(frame);
      if (receivedFrames.length === totalFrames) allReceived.resolve();
    });

    const coalescer = new OutputCoalescer(
      async (bytes) => {
        hostSession.send(bytes);
        await hostPending;
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const payloadBytes = 1_024;
    const expectedPayloads = Array.from({ length: totalFrames }, (_, index) => {
      const buf = new Uint8Array(payloadBytes).fill(index % 251);
      new DataView(buf.buffer).setUint32(0, index, true);
      return buf;
    });

    for (const payload of expectedPayloads) {
      clock.nowMs += 0.01;
      // oxlint-disable-next-line no-await-in-loop -- models sequential backpressured stdout pump
      await coalescer.push(encodeFrame(2, FrameKind.Data, payload));
    }
    await coalescer.flush();
    await allReceived.promise;

    expect(receivedFrames).toHaveLength(totalFrames);
    expect(decoder.bufferedBytes).toBe(0);
    // 2 000 x (9 + 1 024) B = 2 066 000 B -> <= 35 Noise records (>98% frame reduction), every record <= 65 535 B.
    expect(encryptedRecordsFromHost).toBeLessThanOrEqual(35);
    expect(maxRecordBytes).toBeLessThanOrEqual(MAX_PLAINTEXT + 16);
    // One CREDIT per 64 KiB step taken: 2 x 65 535 B, since one full record is a byte short of the step.
    expect(creditFramesToHost).toBeGreaterThanOrEqual(15);
    expect(creditFramesToHost).toBeLessThanOrEqual(Math.floor(totalHostWireBytes / CREDIT_STEP_BYTES));
    expect(totalCreditedBytes).toBeGreaterThanOrEqual(totalHostWireBytes - (CREDIT_STEP_BYTES + MAX_PLAINTEXT + 16));
    for (let index = 0; index < totalFrames; index += 1) {
      const frame = receivedFrames[index];
      expect(frame?.channel).toBe(2);
      expect(frame?.kind).toBe(FrameKind.Data);
      expect(frame?.payload).toEqual(expectedPayloads[index]);
    }

    clientSession.close();
    hostSession.close();
  });
});

describe("Hard QA Gate 3: E2EE FrameDecoder boundary errors = 0", () => {
  test("zero boundary errors across split 9-byte headers, oversized payloads, mixed channels, and session resume", async () => {
    const clock = new VirtualClock();
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();
    const [clientEnd1, hostEnd1] = memoryLinkPair();
    const [clientSession, hostSession] = await Promise.all([
      secureLink(clientEnd1, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
      }),
      secureLink(hostEnd1, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
      }),
    ]);
    clientSession.allowResume();
    hostSession.allowResume();

    const decoder = new FrameDecoder();
    const decoded: { readonly channel: number; readonly kind: number; readonly payload: Uint8Array }[] = [];
    let decodeErrors = 0;
    clientSession.onData((plaintext) => {
      try {
        for (const frame of decoder.push(plaintext)) {
          decoded.push({ channel: frame.channel, kind: frame.kind, payload: frame.payload.slice() });
        }
      } catch {
        decodeErrors += 1;
      }
    });

    const coalescer = new OutputCoalescer(
      (bytes) => {
        hostSession.send(bytes);
      },
      { now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    // Craft frames so a 9-byte header lands directly across the 65 519 B MAX_PLAINTEXT boundary (4 B + 5 B split).
    const utf8 = new TextEncoder();
    const leading = encodeFrame(RPC_CHANNEL, FrameKind.Data, utf8.encode('{"jsonrpc":"2.0","method":"ping"}'));
    const padLength = MAX_PLAINTEXT - HEADER_BYTES - 4;
    const expectedFrames: { readonly channel: number; readonly kind: number; readonly bytes: Uint8Array }[] = [
      { channel: RPC_CHANNEL, kind: FrameKind.Data, bytes: leading },
      {
        channel: 2,
        kind: FrameKind.Data,
        bytes: encodeFrame(2, FrameKind.Data, new Uint8Array(padLength).fill(0x41)),
      },
      // This frame's 9-byte header splits 4 bytes into record 2 and 5 bytes into record 3.
      { channel: 2, kind: FrameKind.Data, bytes: encodeFrame(2, FrameKind.Data, utf8.encode("한글 경계 테스트")) },
      { channel: 2, kind: FrameKind.Resize, bytes: encodeResize(2, 132, 43) },
      { channel: 2, kind: FrameKind.Focus, bytes: encodeFrame(2, FrameKind.Focus, Uint8Array.of(1)) },
      // Multi-record payload (> MAX_PLAINTEXT) spanning two Noise records.
      {
        channel: 3,
        kind: FrameKind.Data,
        bytes: encodeFrame(3, FrameKind.Data, new Uint8Array(80_000).fill(0x5a)),
      },
      // Empty payload + Close after resume.
      { channel: 3, kind: FrameKind.Close, bytes: encodeFrame(3, FrameKind.Close) },
    ];

    // Push first 4 frames before simulated socket drop.
    for (const entry of expectedFrames.slice(0, 4)) {
      clock.nowMs += 0.1;
      // oxlint-disable-next-line no-await-in-loop -- ordered writes under virtual clock
      await coalescer.push(entry.bytes);
    }
    await coalescer.flush();
    await new Promise((resolve) => setImmediate(resolve));

    // Detach both sides and resume over a brand-new link while remaining coalesced frames are sent.
    expect(clientSession.lost(new Error("simulated drop"))).toBe(true);
    expect(hostSession.lost(new Error("simulated drop"))).toBe(true);

    for (const entry of expectedFrames.slice(4)) {
      clock.nowMs += 0.1;
      // oxlint-disable-next-line no-await-in-loop -- ordered writes while detached
      await coalescer.push(entry.bytes);
    }
    await coalescer.flush();

    const [clientEnd2, hostEnd2] = memoryLinkPair();
    const accepted = Promise.withResolvers<boolean>();
    const unsubscribe = hostEnd2.onData((first) => {
      unsubscribe();
      accepted.resolve(hostSession.accept(hostEnd2, first));
    });
    await clientSession.resume(clientEnd2);
    expect(await accepted.promise).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(decodeErrors).toBe(0);
    expect(decoder.bufferedBytes).toBe(0);
    expect(decoded).toHaveLength(expectedFrames.length);
    expect(decoded.map((frame) => [frame.channel, frame.kind])).toEqual(
      expectedFrames.map((entry) => [entry.channel, entry.kind]),
    );
    expect(new TextDecoder("utf-8", { fatal: true }).decode(decoded[2]?.payload)).toBe("한글 경계 테스트");
    expect(decoded[5]?.payload.byteLength).toBe(80_000);
    expect(decoded[6]?.payload.byteLength).toBe(0);

    clientSession.close();
    hostSession.close();
  });

  test("serializes push arriving while a multi-chunk timer drain is in flight", async () => {
    const clock = new VirtualClock();
    const gates: PromiseWithResolvers<void>[] = [];
    const emitted: Uint8Array[] = [];
    let active = 0;
    let maxActive = 0;
    const coalescer = new OutputCoalescer(
      async (bytes) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        emitted.push(bytes.slice());
        const gate = Promise.withResolvers<void>();
        gates.push(gate);
        await gate.promise;
        active -= 1;
      },
      { maxBytes: 4, now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    const drainGates = async (): Promise<void> => {
      await new Promise((resolve) => setImmediate(resolve));
      const gate = gates.shift();
      if (gate === undefined) return;
      gate.resolve();
      return drainGates();
    };

    // Leading idle write.
    const p0 = coalescer.push(Uint8Array.of(1));
    await drainGates();
    await p0;

    // Buffer 3 bytes within window so timer will drain it, then trigger timer while holding its delivery.
    clock.nowMs += 2;
    await coalescer.push(Uint8Array.of(2, 3, 4));
    const advancing = clock.advance(COALESCE_WINDOW_MS);
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(1);

    // Push a 6-byte chunk while timer drain is in flight; must never overlap handler calls or reorder bytes.
    const late = coalescer.push(Uint8Array.of(5, 6, 7, 8, 9, 10));
    await drainGates();
    await advancing;
    await late;
    const tail = clock.advance(COALESCE_WINDOW_MS);
    await drainGates();
    await tail;
    const flushing = coalescer.flush();
    await drainGates();
    await flushing;
    expect(maxActive).toBe(1);
    expect([...concat(emitted)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test("drains thousands of maxBytes slices in order and keeps no promise per slice", async () => {
    const clock = new VirtualClock();
    const sliceCount = 8_000;
    const maxBytes = 4;
    let active = 0;
    let maxActive = 0;
    let receivedSlices = 0;
    let outOfOrder = 0;
    let aliveEarly = 0;
    let aliveLate = 0;

    const coalescer = new OutputCoalescer(
      async (bytes) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const seq = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
        if (seq !== receivedSlices) outOfOrder += 1;
        receivedSlices += 1;
        await Promise.resolve();
        if (receivedSlices === 1_000) aliveEarly = livePromises();
        if (receivedSlices === 7_000) aliveLate = livePromises();
        active -= 1;
      },
      { maxBytes, now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
    );

    // Leading-edge chunk enters interactive window; next big chunk triggers #drainFull across sliceCount - 1 slices.
    const leading = new Uint8Array(maxBytes);
    new DataView(leading.buffer).setUint32(0, 0, true);
    await coalescer.push(leading);

    const bulk = new Uint8Array((sliceCount - 1) * maxBytes);
    const bulkView = new DataView(bulk.buffer);
    for (let i = 1; i < sliceCount; i += 1) bulkView.setUint32((i - 1) * maxBytes, i, true);
    clock.nowMs += 1;
    await coalescer.push(bulk);
    await coalescer.flush();

    expect(maxActive).toBe(1);
    expect(receivedSlices).toBe(sliceCount);
    expect(outOfOrder).toBe(0);
    expect(aliveLate - aliveEarly).toBeLessThan(1_000);
    expect(coalescer.bufferedBytes).toBe(0);
  });
});
