import {
  concatBytes,
  generateHostIdentity,
  generateX25519,
  MAX_BATCH_BYTES,
  MAX_BATCH_PLAINTEXT,
  MAX_PLAINTEXT,
  rawStaticKey,
  secureLink,
  type ByteLink,
  type RecordBatchingOptions,
} from "@doriface/crypto";
import { connectRelayClient, type CreateSocket, type SessionLink } from "@doriface/relay-client";
import { afterEach, describe, expect, test } from "bun:test";
import { defer, runDeferred } from "./support/cleanup.ts";
import { socketFrom, testIp } from "./support/probe.ts";
import { useLocalRelay } from "./support/relay-fixture.ts";
import { startTestHost } from "./support/test-host.ts";

const relay = useLocalRelay();

afterEach(runDeferred);

function wrapSessionWire(session: SessionLink): ByteLink {
  return {
    send: (bytes) => {
      void session.send(bytes);
    },
    onData: (listener) =>
      session.onData((bytes) => {
        listener(bytes);
      }),
    onClose: (listener) => session.onClose(listener),
    close: (code, reason) => session.close(code, reason),
  };
}

function countingClientSocket(ip: string): {
  readonly create: CreateSocket;
  readonly stats: () => {
    readonly receivedFrames: number;
    readonly maxReceivedBytes: number;
    readonly sentFrames: number;
  };
  readonly reset: () => void;
} {
  let receivedFrames = 0;
  let maxReceivedBytes = 0;
  let sentFrames = 0;
  const base = socketFrom(ip);
  const create: CreateSocket = (url) => {
    const ws = base(url);
    const send = ws.send.bind(ws);
    ws.send = (...args: Parameters<WebSocket["send"]>) => {
      if (typeof args[0] !== "string") sentFrames += 1;
      send(...args);
    };
    ws.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      receivedFrames += 1;
      maxReceivedBytes = Math.max(maxReceivedBytes, event.data.byteLength);
    });
    return ws;
  };
  return {
    create,
    stats: () => ({ receivedFrames, maxReceivedBytes, sentFrames }),
    reset: () => {
      receivedFrames = 0;
      maxReceivedBytes = 0;
      sentFrames = 0;
    },
  };
}

async function openSecuredRelayPair(options: {
  readonly clientBatching?: boolean | RecordBatchingOptions;
  readonly hostBatching?: boolean | RecordBatchingOptions;
}) {
  const ip = testIp();
  const host = await startTestHost(relay.url, ip);
  defer(() => host.uplink.stop());
  const hostIdentity = await generateHostIdentity();
  const clientKey = generateX25519();
  const meter = countingClientSocket(ip);

  const clientWs = await connectRelayClient({
    relayUrl: relay.url,
    hostId: host.uplink.hostId,
    createSocket: meter.create,
  });
  defer(() => clientWs.close());
  const session = await host.sessions.take();
  defer(() => session.close());

  const [client, server] = await Promise.all([
    secureLink(clientWs, {
      role: "initiator",
      hostId: hostIdentity.hostId,
      staticKey: rawStaticKey(clientKey),
      remoteStatic: hostIdentity.noise.publicKey,
      recordBatching: options.clientBatching,
    }),
    secureLink(wrapSessionWire(session), {
      role: "responder",
      hostId: hostIdentity.hostId,
      staticKey: rawStaticKey(hostIdentity.noise),
      authorize: () => ({ accept: true }),
      recordBatching: options.hostBatching,
    }),
  ]);
  defer(() => client.close());
  defer(() => server.close());
  // Reset frame counts after handshake flights so measurements reflect transport records only.
  meter.reset();
  return { client, server, meter, host, ip };
}

function collectBytes(link: ByteLink, expectedBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const done = Promise.withResolvers<Uint8Array>();
  const off = link.onData((chunk) => {
    chunks.push(chunk.slice());
    total += chunk.byteLength;
    if (total >= expectedBytes) {
      off();
      done.resolve(concatBytes(...chunks));
    }
  });
  return done.promise;
}

describe("negotiated Noise-record batching through the real relay", () => {
  test("cuts relayed WebSocket frames by >= 70% on 2 MiB bulk output with 100% byte-for-byte fidelity and 0 ms keystrokes", async () => {
    const { client, server, meter } = await openSecuredRelayPair({
      clientBatching: true,
      hostBatching: true,
    });
    expect(client.recordBatching).toBe(true);
    expect(server.recordBatching).toBe(true);

    // 4 x MAX_BATCH_PLAINTEXT (~2.096 MiB = 32 x 64 KiB Noise records) packed into 4 x 512 KiB WS messages!
    const parts = Array.from({ length: 4 }, () => crypto.getRandomValues(new Uint8Array(MAX_BATCH_PLAINTEXT)));
    const bulk = concatBytes(...parts);
    const receivedBulk = collectBytes(client, bulk.byteLength);
    for (const part of parts) server.send(part);
    const actualBulk = await receivedBulk;

    const afterBulk = meter.stats();
    expect(actualBulk).toEqual(bulk);
    // 32 Noise records packed into 4 relayed WS messages = 87.5% frame reduction (well above 70%).
    expect(afterBulk.receivedFrames).toBe(4);
    expect(afterBulk.maxReceivedBytes).toBe(MAX_BATCH_BYTES);
    expect(1 - afterBulk.receivedFrames / Math.ceil(bulk.byteLength / MAX_PLAINTEXT)).toBeGreaterThanOrEqual(0.7);
    expect(server.counters.sent).toBe(32);
    expect(client.counters.received).toBe(32);

    // Keystrokes from client flush immediately (0 ms, one WS frame per keystroke, zero batching delay).
    const keystrokes = ["k", "e", "y", "\x03", "한"];
    const encoder = new TextEncoder();
    const expectedKeys = concatBytes(...keystrokes.map((k) => encoder.encode(k)));
    const receivedKeys = collectBytes(server, expectedKeys.byteLength);
    const sentBefore = meter.stats().sentFrames;
    for (const key of keystrokes) {
      client.send(encoder.encode(key));
    }
    expect(meter.stats().sentFrames - sentBefore).toBe(keystrokes.length);
    expect(await receivedKeys).toEqual(expectedKeys);
  });

  test("falls back cleanly to single-record framing when either peer does not advertise batching", async () => {
    const payload = crypto.getRandomValues(new Uint8Array(200_000));
    const expectedRecords = Math.ceil(payload.byteLength / MAX_PLAINTEXT);

    // New client + un-upgraded host
    const a = await openSecuredRelayPair({ clientBatching: true, hostBatching: false });
    expect(a.client.recordBatching).toBe(false);
    expect(a.server.recordBatching).toBe(false);
    const gotA = collectBytes(a.client, payload.byteLength);
    a.server.send(payload);
    expect(await gotA).toEqual(payload);
    expect(a.meter.stats().receivedFrames).toBe(expectedRecords);

    // Un-upgraded client + new host
    const b = await openSecuredRelayPair({ clientBatching: false, hostBatching: true });
    expect(b.client.recordBatching).toBe(false);
    expect(b.server.recordBatching).toBe(false);
    const gotB = collectBytes(b.client, payload.byteLength);
    b.server.send(payload);
    expect(await gotB).toEqual(payload);
    expect(b.meter.stats().receivedFrames).toBe(expectedRecords);
  });
});
