import { describe, expect, test } from "bun:test";
import { concatBytes } from "./encoding.ts";
import { generateHostIdentity, generateX25519 } from "./identity.ts";
import { CloseCode } from "./link.ts";
import { MAX_MESSAGE, TAG_LENGTH } from "./noise/cipher-state.ts";
import {
  decodeHello,
  decodeReply,
  decodeReplyPayload,
  encodePairingHello,
  encodeReply,
  encodeSessionHello,
  fitLanUrls,
  RECORD_BATCH_VERSION,
} from "./payloads.ts";
import {
  DEFAULT_BATCH_WINDOW_MS,
  MAX_BATCH_BYTES,
  MAX_BATCH_PLAINTEXT,
  packRecordBatch,
  packRecordBatches,
  RECORD_LENGTH_BYTES,
  RecordBatcher,
  type RecordBatchingOptions,
  unpackRecordBatch,
} from "./record-batch.ts";
import { secureLink } from "./secure-link.ts";
import { rawStaticKey } from "./static-key.ts";
import { CodedCloseError, memoryLinkPair, nextClose } from "./testing/memory-link.ts";
import { collect, flush, tamperNext } from "./testing/secure-link-fixture.ts";
import { MAX_PLAINTEXT } from "./transport.ts";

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

  readonly schedule = (callback: () => void, delayMs: number): (() => void) => {
    const timer: FakeTimer = {
      id: this.#nextId++,
      fireAt: this.nowMs + Math.max(0, delayMs),
      callback,
      cancelled: false,
    };
    this.timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  };

  activeTimers(): number {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }

  advance(ms: number): void {
    const target = this.nowMs + ms;
    for (;;) {
      const next = this.timers
        .filter((timer) => !timer.cancelled && timer.fireAt <= target)
        .toSorted((a, b) => a.fireAt - b.fireAt || a.id - b.id)[0];
      if (next === undefined) break;
      next.cancelled = true;
      this.nowMs = next.fireAt;
      next.callback();
    }
    this.nowMs = target;
  }
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function handshakePair(opts: {
  readonly initiatorBatching?: boolean | RecordBatchingOptions;
  readonly responderBatching?: boolean | RecordBatchingOptions;
  readonly early?: Uint8Array;
  readonly lanUrls?: readonly string[];
  readonly rekeyInterval?: number;
  readonly synchronous?: boolean;
  readonly answerEarly?: (early: Uint8Array, session: { send(bytes: Uint8Array): void }) => void;
}) {
  const host = await generateHostIdentity();
  const clientKey = generateX25519();
  const [clientEnd, hostEnd] = memoryLinkPair(opts.synchronous);
  const [client, server] = await Promise.all([
    secureLink(clientEnd, {
      role: "initiator",
      hostId: host.hostId,
      staticKey: rawStaticKey(clientKey),
      remoteStatic: host.noise.publicKey,
      early: opts.early,
      rekeyInterval: opts.rekeyInterval,
      recordBatching: opts.initiatorBatching,
    }),
    secureLink(hostEnd, {
      role: "responder",
      hostId: host.hostId,
      staticKey: rawStaticKey(host.noise),
      authorize: () => ({ accept: true }),
      lanUrls: opts.lanUrls,
      rekeyInterval: opts.rekeyInterval,
      answerEarly: opts.answerEarly,
      recordBatching: opts.responderBatching,
    }),
  ]);
  return { client, server, clientEnd, hostEnd };
}

describe("record-batch codec", () => {
  test("packs and unpacks single and multiple Noise records cleanly up to 512 KiB", () => {
    const records = [
      new Uint8Array(TAG_LENGTH).fill(0x11),
      new Uint8Array(1024).fill(0x22),
      new Uint8Array(MAX_MESSAGE).fill(0x33),
    ];
    const packed = packRecordBatch(records);
    expect(packed.byteLength).toBe(records.reduce((sum, rec) => sum + RECORD_LENGTH_BYTES + rec.byteLength, 0));
    const unpacked = unpackRecordBatch(packed);
    expect(unpacked).toHaveLength(records.length);
    for (const [index, record] of records.entries()) {
      expect(unpacked[index]).toEqual(record);
    }
  });

  test("MAX_BATCH_PLAINTEXT seals into 8 Noise records that fill exactly MAX_BATCH_BYTES (512 KiB)", () => {
    const fullCount = Math.floor(MAX_BATCH_PLAINTEXT / MAX_PLAINTEXT);
    const tailPlain = MAX_BATCH_PLAINTEXT % MAX_PLAINTEXT;
    expect(fullCount).toBe(7);
    expect(tailPlain).toBe(65_511);
    const records = [
      ...Array.from({ length: fullCount }, () => new Uint8Array(MAX_MESSAGE).fill(0xaa)),
      new Uint8Array(tailPlain + TAG_LENGTH).fill(0xbb),
    ];
    const batches = packRecordBatches(records);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.byteLength).toBe(MAX_BATCH_BYTES);
    expect(unpackRecordBatch(batches[0] ?? new Uint8Array(0))).toHaveLength(8);
  });

  test("packRecordBatches respects firstBatchMaxBytes so a partially used flow-control window fills without stalling", () => {
    const records = Array.from({ length: 8 }, (_, i) => new Uint8Array(MAX_MESSAGE).fill(i + 1));
    // Simulate 300 KiB already in flight inside a 512 KiB session window -> 212 KiB available.
    const available = 212 * 1024;
    const batches = packRecordBatches(records, MAX_BATCH_BYTES, available);
    expect(batches).toHaveLength(2);
    // First batch fits 3 full records (196 611 B <= 212 KiB); remaining 5 pack into one batch (327 685 B <= 512 KiB).
    expect(batches[0]?.byteLength).toBe(3 * (RECORD_LENGTH_BYTES + MAX_MESSAGE));
    expect(batches[1]?.byteLength).toBe(5 * (RECORD_LENGTH_BYTES + MAX_MESSAGE));
    expect(unpackRecordBatch(batches[0] ?? new Uint8Array(0))).toHaveLength(3);
    expect(unpackRecordBatch(batches[1] ?? new Uint8Array(0))).toHaveLength(5);

    // When available window cannot fit even one record, packs at full maxBatchBytes cleanly.
    const blocked = packRecordBatches(records, MAX_BATCH_BYTES, 1024);
    expect(blocked).toHaveLength(2);
    expect(blocked[0]?.byteLength).toBe(7 * (RECORD_LENGTH_BYTES + MAX_MESSAGE));
  });

  test("rejects empty, truncated, oversized, or under-tag batches", () => {
    expect(() => packRecordBatch([])).toThrow(RangeError);
    expect(() => packRecordBatch([new Uint8Array(TAG_LENGTH - 1)])).toThrow(RangeError);
    expect(() => unpackRecordBatch(new Uint8Array(0))).toThrow(RangeError);
    expect(() => unpackRecordBatch(new Uint8Array(RECORD_LENGTH_BYTES + TAG_LENGTH - 1))).toThrow(RangeError);
    expect(() => unpackRecordBatch(new Uint8Array(MAX_BATCH_BYTES + 1))).toThrow(RangeError);

    // Length claims 32 bytes, only 20 follow.
    const truncated = new Uint8Array(2 + 20);
    new DataView(truncated.buffer).setUint16(0, 32, true);
    expect(() => unpackRecordBatch(truncated)).toThrow(RangeError);

    // Trailing single byte after a valid record.
    const valid = packRecordBatch([new Uint8Array(TAG_LENGTH).fill(1)]);
    expect(() => unpackRecordBatch(concatBytes(valid, Uint8Array.of(0)))).toThrow(RangeError);

    // Record length shorter than 16-byte Poly1305 tag.
    const tiny = new Uint8Array(2 + 16);
    new DataView(tiny.buffer).setUint16(0, 15, true);
    expect(() => unpackRecordBatch(tiny)).toThrow(RangeError);
  });
});

describe("handshake capability negotiation (backward compatible)", () => {
  test("encodes and decodes optional batch:1 capability without breaking legacy payloads", () => {
    const legacy = encodeSessionHello(utf8("hi"));
    expect(decodeText(legacy)).toBe('{"v":1}\nhi');
    expect(decodeHello("IK", legacy)).toEqual({ kind: "session", early: utf8("hi"), stream: undefined });

    const offered = encodeSessionHello(utf8("hi"), undefined, { recordBatching: true });
    expect(decodeText(offered)).toBe(`{"v":1,"batch":${RECORD_BATCH_VERSION}}\nhi`);
    expect(decodeHello("IK", offered)).toEqual({
      kind: "session",
      early: utf8("hi"),
      stream: undefined,
      recordBatching: true,
    });

    const pairingOffered = encodePairingHello("laptop", undefined, { recordBatching: true });
    expect(decodeHello("IKpsk2", pairingOffered)).toEqual({
      kind: "pairing",
      name: "laptop",
      stream: undefined,
      recordBatching: true,
    });

    // Unknown or non-1 batch values degrade gracefully without throwing.
    expect(decodeHello("IK", utf8('{"v":1,"batch":2}\n'))).toEqual({
      kind: "session",
      early: new Uint8Array(0),
      stream: undefined,
    });
    expect(decodeReplyPayload(utf8('{"v":1,"lan":[],"batch":99}\n'))).toEqual({
      lanUrls: [],
      recordBatching: false,
    });

    const replyWithBatch = encodeReply(["ws://192.0.2.10:7766/v1/e2ee"], { recordBatching: true });
    expect(decodeReply(replyWithBatch)).toEqual(["ws://192.0.2.10:7766/v1/e2ee"]);
    expect(decodeReplyPayload(replyWithBatch)).toEqual({
      lanUrls: ["ws://192.0.2.10:7766/v1/e2ee"],
      recordBatching: true,
    });
  });

  test("fitLanUrls reserves room for batch:1 so 8 long IPv6 LAN URLs never overflow the 256-byte reply line", async () => {
    const lan = Array.from({ length: 8 }, (_, i) => `ws://[2001:db8:1234:5678:9abc:def0:1234:56${i}0]:65535/v1/e2ee`);
    const fitted = fitLanUrls(lan, { recordBatching: true });
    expect(encodeReply(fitted, { recordBatching: true }).byteLength).toBeLessThanOrEqual(256);

    const { client, server } = await handshakePair({
      initiatorBatching: true,
      responderBatching: true,
      lanUrls: lan,
    });
    expect(client.recordBatching).toBe(true);
    expect(server.recordBatching).toBe(true);
    expect(client.lanUrls).toEqual(fitted);
    client.close();
    server.close();
  });

  test("backward compatibility: un-upgraded host or un-upgraded client falls back to exact single-record wire framing", async () => {
    // New client + legacy host (responder does NOT enable batching).
    const newClientOldHost = await handshakePair({ initiatorBatching: true, responderBatching: false });
    expect(newClientOldHost.client.recordBatching).toBe(false);
    expect(newClientOldHost.server.recordBatching).toBe(false);

    const atOldHost = collect(newClientOldHost.server);
    const atNewClient = collect(newClientOldHost.client);
    const beforeHostSends = newClientOldHost.hostEnd.sent.length;
    const bulk = crypto.getRandomValues(new Uint8Array(200_000));
    newClientOldHost.server.send(bulk);
    newClientOldHost.client.send(utf8("keystroke"));
    await flush();

    // Unbatched: 200 000 B splits into 4 individual raw Noise records (max 65 535 B each, no 2-byte prefix).
    const rawRecords = newClientOldHost.hostEnd.sent.slice(beforeHostSends);
    expect(rawRecords).toHaveLength(Math.ceil(bulk.byteLength / MAX_PLAINTEXT));
    expect(Math.max(...rawRecords.map((record) => record.byteLength))).toBe(MAX_MESSAGE);
    expect(concatBytes(...atNewClient)).toEqual(bulk);
    expect(atOldHost).toEqual([utf8("keystroke")]);
    newClientOldHost.client.close();
    newClientOldHost.server.close();

    // Legacy client + new host (initiator does NOT enable batching).
    const oldClientNewHost = await handshakePair({ initiatorBatching: false, responderBatching: true });
    expect(oldClientNewHost.client.recordBatching).toBe(false);
    expect(oldClientNewHost.server.recordBatching).toBe(false);

    const atOldClient = collect(oldClientNewHost.client);
    const beforeNewHostSends = oldClientNewHost.hostEnd.sent.length;
    oldClientNewHost.server.send(bulk);
    await flush();
    const hostRawRecords = oldClientNewHost.hostEnd.sent.slice(beforeNewHostSends);
    expect(hostRawRecords).toHaveLength(Math.ceil(bulk.byteLength / MAX_PLAINTEXT));
    expect(Math.max(...hostRawRecords.map((record) => record.byteLength))).toBe(MAX_MESSAGE);
    expect(concatBytes(...atOldClient)).toEqual(bulk);
    oldClientNewHost.client.close();
    oldClientNewHost.server.close();
  });
});

describe("negotiated Noise-record batching (deterministic virtual clock, 0 fixed sleeps)", () => {
  test("achieves >= 70% WebSocket frame reduction on bulk output with 100% byte-for-byte fidelity", async () => {
    const clock = new VirtualClock();
    const { client, server, hostEnd } = await handshakePair({
      initiatorBatching: true,
      responderBatching: { enabled: true, windowMs: DEFAULT_BATCH_WINDOW_MS, clock },
    });
    expect(client.recordBatching).toBe(true);
    expect(server.recordBatching).toBe(true);

    const received = collect(client);
    const beforeFrames = hostEnd.sent.length;

    // 200 small 1 KiB chunks in a 10 ms burst (200 KiB total): leading-edge chunk 0 + 199 batched at 16 ms = 2 frames!
    const smallInputs = Array.from({ length: 200 }, (_, i) => new Uint8Array(1024).fill((i * 13) % 256));
    for (const chunk of smallInputs) {
      server.send(chunk);
      clock.nowMs += 0.05;
    }
    expect(clock.activeTimers()).toBe(1);
    clock.advance(DEFAULT_BATCH_WINDOW_MS);
    await flush();

    const smallBurstFrames = hostEnd.sent.slice(beforeFrames);
    // 200 chunks -> 2 WS messages (99% reduction, well over 70%).
    expect(smallBurstFrames.length).toBeLessThanOrEqual(2);
    expect(smallBurstFrames.every((frame) => frame.byteLength <= MAX_BATCH_BYTES)).toBe(true);
    expect(concatBytes(...received)).toEqual(concatBytes(...smallInputs));
    expect(clock.activeTimers()).toBe(0);

    // Now test sustained 2 MiB bulk output (32 x 65 519 B full Noise records) -> <= 5 WS messages (>= 84% reduction
    // even compared to 64 KiB single-record framing!).
    received.length = 0;
    const beforeLarge = hostEnd.sent.length;
    clock.advance(DEFAULT_BATCH_WINDOW_MS); // start from idle
    const largeInputs = Array.from({ length: 32 }, (_, i) => new Uint8Array(MAX_PLAINTEXT).fill((i * 29) % 256));
    for (const chunk of largeInputs) {
      server.send(chunk);
      clock.nowMs += 0.1;
    }
    clock.advance(DEFAULT_BATCH_WINDOW_MS);
    await flush();

    const largeFrames = hostEnd.sent.slice(beforeLarge);
    // 32 Noise records -> 1 leading-edge + 4 full 7-record batches + 1 tail = <= 6 WS messages (>= 81% reduction vs 32).
    expect(largeFrames.length).toBeLessThanOrEqual(6);
    expect(1 - largeFrames.length / largeInputs.length).toBeGreaterThanOrEqual(0.7);
    expect(largeFrames.every((frame) => frame.byteLength <= MAX_BATCH_BYTES)).toBe(true);
    expect(concatBytes(...received)).toEqual(concatBytes(...largeInputs));
    // Every individual Noise record is still counted in counters (1:1 with Noise nonces).
    expect(server.counters.sent).toBe(200 + 32);
    expect(client.counters.received).toBe(200 + 32);

    client.close();
    server.close();
  });

  test("large writes (2 MiB) pack into minimal 512 KiB WS messages at 0 ms even when windowMs = 0", async () => {
    const { client, server, hostEnd } = await handshakePair({
      initiatorBatching: true,
      responderBatching: true,
    });
    const received = collect(client);
    const before = hostEnd.sent.length;

    // 4 x MAX_BATCH_PLAINTEXT chunks (matching OutputCoalescer): 32 Noise records -> 4 exact 512 KiB WS messages (87.5% reduction!).
    const parts = Array.from({ length: 4 }, () => crypto.getRandomValues(new Uint8Array(MAX_BATCH_PLAINTEXT)));
    for (const part of parts) server.send(part);
    await flush();

    const frames = hostEnd.sent.slice(before);
    expect(frames).toHaveLength(4);
    expect(frames.every((frame) => frame.byteLength === MAX_BATCH_BYTES)).toBe(true);
    expect(concatBytes(...received)).toEqual(concatBytes(...parts));
    expect(server.counters.sent).toBe(32);
    expect(client.counters.received).toBe(32);

    // One single contiguous 2 MiB send() packs 32 Noise records (31 full + 1 tail) into 5 WS messages (84.4% reduction).
    received.length = 0;
    const beforeSingle = hostEnd.sent.length;
    const contiguous = crypto.getRandomValues(new Uint8Array(4 * MAX_BATCH_PLAINTEXT));
    server.send(contiguous);
    await flush();
    const singleFrames = hostEnd.sent.slice(beforeSingle);
    expect(singleFrames).toHaveLength(5);
    expect(singleFrames.every((frame) => frame.byteLength <= MAX_BATCH_BYTES)).toBe(true);
    expect(concatBytes(...received)).toEqual(contiguous);

    client.close();
    server.close();
  });

  test("zero added latency on keystrokes, interactive input, and sendImmediate mid-burst", async () => {
    const hostClock = new VirtualClock();
    const clientClock = new VirtualClock();
    const { client, server, clientEnd, hostEnd } = await handshakePair({
      // Production client setting: windowMs = 0 (never delays interactive input/keystrokes/RPCs).
      initiatorBatching: { enabled: true, windowMs: 0, clock: clientClock },
      responderBatching: { enabled: true, windowMs: DEFAULT_BATCH_WINDOW_MS, clock: hostClock },
    });
    const atServer = collect(server);
    const atClient = collect(client);

    // 10 rapid keystrokes 1 ms apart from client -> EVERY ONE flushes synchronously at 0 ms with 0 armed timers!
    const beforeClient = clientEnd.sent.length;
    const keys = "hello\x03한글!";
    for (const ch of keys) {
      client.send(utf8(ch));
      clientClock.nowMs += 1;
      expect(clientClock.activeTimers()).toBe(0);
    }
    expect(clientEnd.sent.length - beforeClient).toBe([...keys].length);
    await flush();
    expect(decodeText(concatBytes(...atServer))).toBe(keys);

    // Idle host echo flushes synchronously at 0 ms (leading edge, 0 armed timers).
    const beforeHost = hostEnd.sent.length;
    server.send(utf8("echo-a"));
    expect(hostEnd.sent.length - beforeHost).toBe(1);
    expect(hostClock.activeTimers()).toBe(0);

    // During an active burst on the host, sendImmediate flushes queued burst + urgent control message at 0 ms!
    hostClock.nowMs += 1;
    server.send(utf8("burst-1"));
    expect(hostClock.activeTimers()).toBe(1);
    expect(hostEnd.sent.length - beforeHost).toBe(1);

    server.sendImmediate(utf8("urgent-ctrl"));
    expect(hostClock.activeTimers()).toBe(0);
    expect(hostEnd.sent.length - beforeHost).toBe(2);
    await flush();
    expect(atClient.map(decodeText)).toEqual(["echo-a", "burst-1", "urgent-ctrl"]);

    client.close();
    server.close();
  });

  test("maintains exact fidelity across REKEY boundaries, early answers, and polite close tail flush", async () => {
    const clock = new VirtualClock();
    const early = utf8('{"jsonrpc":"2.0","id":0,"method":"hello"}\n');
    const answer = utf8('{"jsonrpc":"2.0","id":0,"result":{"ok":true}}\n');
    const { client, server } = await handshakePair({
      initiatorBatching: true,
      responderBatching: { enabled: true, windowMs: DEFAULT_BATCH_WINDOW_MS, clock },
      early,
      rekeyInterval: 3,
      synchronous: true,
      answerEarly: (_early, session) => session.send(answer),
    });
    const atServer = collect(server);
    const atClient = collect(client);
    await flush();
    expect(atServer).toEqual([early]);
    expect(atClient).toEqual([answer]);

    // Send 10 chunks crossing multiple rekey intervals (3, 6, 9) inside a single burst, then polite close() flushes tail!
    const chunks = Array.from({ length: 10 }, (_, i) => utf8(`chunk-${i};`));
    for (const chunk of chunks) {
      server.send(chunk);
      clock.nowMs += 0.5;
    }
    expect(clock.activeTimers()).toBe(1);
    // Polite close flushes buffered tail records before closing the socket and clears timer.
    server.close();
    expect(clock.activeTimers()).toBe(0);
    await flush();
    expect(decodeText(concatBytes(...atClient))).toBe(decodeText(concatBytes(answer, ...chunks)));
  });

  test("closes with 4400 on malformed or tampered batched Noise frames", async () => {
    const { client, server, hostEnd } = await handshakePair({
      initiatorBatching: true,
      responderBatching: true,
    });
    const closed = nextClose(client);
    tamperNext(hostEnd, (batch) => {
      const bad = batch.slice();
      // Corrupt a ciphertext byte inside the 2nd record of the batch.
      bad[bad.byteLength - 1] = (bad[bad.byteLength - 1] ?? 0) ^ 0xff;
      return [bad];
    });
    server.send(new Uint8Array(MAX_PLAINTEXT + 100));
    expect(await closed).toMatchObject({ code: CloseCode.CryptoFailure });
    server.close();
  });

  test("session resume (0x04) replays missed records as packed batches with exact counters and 0 data loss", async () => {
    const clock = new VirtualClock();
    const { client, server, clientEnd, hostEnd } = await handshakePair({
      initiatorBatching: true,
      responderBatching: { enabled: true, windowMs: DEFAULT_BATCH_WINDOW_MS, clock },
    });
    client.allowResume();
    server.allowResume();
    const atClient = collect(client);

    server.send(utf8("before-drop|"));
    await flush();
    expect(decodeText(concatBytes(...atClient))).toBe("before-drop|");

    // Queue 4 burst records inside the 16 ms window, then drop the link before the timer fires!
    clock.nowMs += 1;
    server.send(utf8("queued-1|"));
    server.send(utf8("queued-2|"));
    server.send(utf8("queued-3|"));
    server.send(utf8("queued-4|"));
    expect(clock.activeTimers()).toBe(1);

    const dropErr = new CodedCloseError(1006, "dropped");
    clientEnd.end(dropErr);
    hostEnd.end(dropErr);
    await flush();
    // Detach cleared the pending batcher timer cleanly; RecordRing still holds all 4 records!
    expect(clock.activeTimers()).toBe(0);
    expect(server.detached).toBe(true);
    expect(client.detached).toBe(true);

    // Send 2 more records while detached.
    server.send(utf8("detached-5|"));
    server.send(utf8("detached-6"));

    // Resume on a fresh link: host sends 1 resume answer + 1 packed batch containing all 6 missed records!
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const accepted = new Promise<boolean>((resolve) => {
      const off = newHostEnd.onData((first) => {
        off();
        resolve(server.accept(newHostEnd, first));
      });
    });
    await client.resume(newClientEnd);
    expect(await accepted).toBe(true);
    await flush();

    // 1 resume answer + 1 packed batch (6 records in a single WS message instead of 6 separate WS messages!).
    expect(newHostEnd.sent).toHaveLength(2);
    expect(decodeText(concatBytes(...atClient))).toBe(
      "before-drop|queued-1|queued-2|queued-3|queued-4|detached-5|detached-6",
    );
    expect(client.counters.received).toBe(server.counters.sent);

    // Post-resume sends continue working seamlessly.
    clock.advance(DEFAULT_BATCH_WINDOW_MS);
    server.send(utf8("|after-resume"));
    await flush();
    expect(decodeText(concatBytes(...atClient))).toBe(
      "before-drop|queued-1|queued-2|queued-3|queued-4|detached-5|detached-6|after-resume",
    );

    client.close();
    server.close();
  });

  test("RecordBatcher flushes full batches mid-burst and clears timers on clear()", () => {
    const clock = new VirtualClock();
    const emitted: Uint8Array[] = [];
    const batcher = new RecordBatcher((batch) => emitted.push(batch), {
      windowMs: DEFAULT_BATCH_WINDOW_MS,
      maxBatchBytes: MAX_BATCH_BYTES,
      now: clock.now,
      schedule: clock.schedule,
    });

    // Leading edge flushes at 0 ms.
    batcher.push([new Uint8Array(TAG_LENGTH).fill(1)]);
    expect(emitted).toHaveLength(1);
    expect(clock.activeTimers()).toBe(0);

    // 8 full MAX_MESSAGE records within 1 ms -> 7 fit in 1 batch (458 759 B), 8th stays queued for timer.
    clock.nowMs += 1;
    batcher.push(Array.from({ length: 8 }, () => new Uint8Array(MAX_MESSAGE).fill(2)));
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.byteLength).toBe(7 * (RECORD_LENGTH_BYTES + MAX_MESSAGE));
    expect(batcher.queuedRecords).toBe(1);
    expect(clock.activeTimers()).toBe(1);

    batcher.clear();
    expect(batcher.queuedRecords).toBe(0);
    expect(batcher.queuedBytes).toBe(0);
    expect(clock.activeTimers()).toBe(0);
  });
});
