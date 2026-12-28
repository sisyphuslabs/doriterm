import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeBatch,
  decodeMux,
  encodeData,
  encodeOpen,
  MUX_HEADER_BYTES,
  MuxType,
  type SessionLink,
  SESSION_WINDOW_BYTES,
} from "@doriface/relay-client";
import type { ServerWebSocket } from "bun";
import { IDLE_COALESCE_WINDOW_MS, INTERACTIVE_WINDOW_MS, OutputCoalescer } from "../output-coalescer.ts";
import { VirtualClock } from "../testing/virtual-clock.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { HostUplink } from "./host-uplink.ts";

const stateDir = mkdtempSync(join(tmpdir(), "dh-uplink-log-"));
const identity = loadHostIdentity(stateDir);

let answered = Promise.withResolvers<ServerWebSocket<unknown>>();
/** The URL the last uplink dialed. */
let dialed: URL | undefined;
/** Gets each binary message an uplink sends after its challenge answer. */
let afterAnswer: (message: Uint8Array) => void = () => {};
const answeredSockets = new WeakSet<ServerWebSocket<unknown>>();
/** A relay that challenges each uplink and hands the test its socket once the host has answered. */
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => {
    dialed = new URL(request.url);
    return server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 });
  },
  websocket: {
    open: (ws) => {
      ws.send(new Uint8Array(32));
    },
    message: (ws, message) => {
      if (typeof message === "string") return;
      if (answeredSockets.has(ws)) return afterAnswer(new Uint8Array(message));
      answeredSockets.add(ws);
      answered.resolve(ws);
    },
  },
});

afterAll(async () => {
  await relay.stop(true);
  rmSync(stateDir, { recursive: true, force: true });
});

test.each([
  [4408, "idle", "4408: idle"],
  [4408, "", "4408"],
  [4408, "too\tfar\u00e9", "4408: too?far?"],
  [4403, "relay auth timed out", "4403: relay auth timed out"],
])(
  "a closed uplink is logged with the relay's reason beside the code: %p %p reads (%s)",
  async (code, reason, shown) => {
    answered = Promise.withResolvers();
    const closed = Promise.withResolvers<string>();
    const uplink = new HostUplink({
      relayUrl: `http://127.0.0.1:${relay.port}`,
      identity,
      log: (line) => {
        if (line.startsWith("relay: uplink closed")) closed.resolve(line);
      },
    });
    await uplink.start({ onSession: () => {}, onConnected: () => {} });
    try {
      (await answered.promise).close(code, reason);
      expect(await closed.promise).toMatch(new RegExp(`^relay: uplink closed \\(${shown.replaceAll("?", "\\?")}\\); `));
    } finally {
      await uplink.stop();
    }
  },
);

test("the uplink's status follows it: up once answered, reconnecting with the close's reason, stopped on a final close (#2378)", async () => {
  answered = Promise.withResolvers();
  const uplink = new HostUplink({ relayUrl: `http://127.0.0.1:${relay.port}`, identity, log: () => {} });
  let told = Promise.withResolvers<void>();
  const changed = async (): Promise<void> => {
    await told.promise;
    told = Promise.withResolvers();
  };
  await uplink.start({ onSession: () => {}, onConnected: () => {}, onStatus: () => told.resolve() });
  try {
    expect(uplink.status.state).toBe("reconnecting");
    const first = await answered.promise;
    await changed();
    expect(uplink.status).toMatchObject({ state: "up", reason: null });
    answered = Promise.withResolvers();
    first.close(4408, "idle");
    await changed();
    expect(uplink.status).toMatchObject({ state: "reconnecting", reason: "4408: idle" });
    (await answered.promise).close(4409, "replaced");
    await changed();
    expect(uplink.status.state).toBe("up");
    await changed();
    expect(uplink.status).toMatchObject({
      state: "stopped",
      reason: "4409: another doriface-host with this identity took over the uplink",
    });
  } finally {
    await uplink.stop();
  }
});

test("the uplink dials ?batch=1 and sends what several sessions send at once as one BATCH message", async () => {
  answered = Promise.withResolvers();
  const uplink = new HostUplink({ relayUrl: `http://127.0.0.1:${relay.port}`, identity, log: () => {} });
  const sessions: SessionLink[] = [];
  const allOpen = Promise.withResolvers<void>();
  const onSession = (session: SessionLink): void => {
    sessions.push(session);
    if (sessions.length === 3) allOpen.resolve();
  };
  await uplink.start({ onSession, onConnected: () => {} });
  const sent = Promise.withResolvers<Uint8Array>();
  afterAnswer = (message) => sent.resolve(message);
  try {
    const relaySide = await answered.promise;
    expect(dialed?.searchParams.get("batch")).toBe("1");
    for (const id of [1, 2, 3]) relaySide.send(encodeOpen(id));
    await allOpen.promise;
    await Promise.all(sessions.map((session) => session.send(new Uint8Array([session.sessionId]))));
    const message = await sent.promise;
    expect(decodeMux(message).type).toBe(MuxType.Batch);
    expect(decodeBatch(message.subarray(MUX_HEADER_BYTES))).toEqual(
      [1, 2, 3].map((id) => encodeData(id, new Uint8Array([id]))),
    );
  } finally {
    afterAnswer = () => {};
    await uplink.stop();
  }
});

test("a session that stalled logs its credit stalls when it ends, and one that never stalled logs none", async () => {
  answered = Promise.withResolvers();
  const lines: string[] = [];
  const first = Promise.withResolvers<SessionLink>();
  const second = Promise.withResolvers<SessionLink>();
  let opened = 0;
  const uplink = new HostUplink({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    identity,
    log: (line) => {
      lines.push(line);
    },
  });
  await uplink.start({
    onConnected: () => {},
    onSession: (session) => {
      opened += 1;
      (opened === 1 ? first : second).resolve(session);
    },
  });
  try {
    const relaySide = await answered.promise;
    relaySide.send(encodeOpen(101));
    const stalled = await first.promise;
    // Enforce credit, fill the window, then queue a send that cannot go until credit returns.
    expect(stalled.credited(0)).toBe(true);
    await stalled.send(new Uint8Array(SESSION_WINDOW_BYTES));
    const queued = stalled.send(new Uint8Array(1));
    queued.catch(() => undefined);
    const stalledEnded = Promise.withResolvers<void>();
    stalled.onClose(() => stalledEnded.resolve());
    stalled.close();
    await stalledEnded.promise;

    const stallLine = lines.find((line) => line.includes(`session ${stalled.sessionId} credit stalls`));
    expect(stallLine).toBeDefined();
    expect(stallLine).toMatch(/^relay: session \d+ credit stalls: count=1 total_ms=\d+ longest_ms=\d+$/);

    relaySide.send(encodeOpen(102));
    const clean = await second.promise;
    expect(clean.credited(0)).toBe(true);
    await clean.send(new Uint8Array(1));
    const cleanEnded = Promise.withResolvers<void>();
    clean.onClose(() => cleanEnded.resolve());
    clean.close();
    await cleanEnded.promise;
    expect(lines.filter((line) => line.includes(`session ${clean.sessionId} credit stalls`))).toEqual([]);
  } finally {
    await uplink.stop();
  }
});

test("a watch hears the state the uplink is in when it starts, then each state the uplink enters, by name only", async () => {
  answered = Promise.withResolvers();
  const uplink = new HostUplink({ relayUrl: `http://127.0.0.1:${relay.port}`, identity, log: () => {} });
  const phases: string[] = [];
  const unwatch = uplink.watch((phase) => phases.push(phase));
  const up = Promise.withResolvers<void>();
  await uplink.start({ onSession: () => {}, onConnected: () => up.resolve() });
  try {
    await up.promise;
    // Wait for this socket on the server before the next test replaces the shared answer promise.
    await answered.promise;
    expect(phases).toEqual(["connecting", "connecting", "answered"]);
    const late: string[] = [];
    uplink.watch((phase) => late.push(phase));
    expect(late).toEqual(["answered"]);
    unwatch();
  } finally {
    await uplink.stop();
  }
  expect(phases).toEqual(["connecting", "connecting", "answered"]);
});

test("four staggered idle pipes leave as one real uplink batch with separate ordered payloads", async () => {
  answered = Promise.withResolvers();
  const uplink = new HostUplink({ relayUrl: `http://127.0.0.1:${relay.port}`, identity, log: () => {} });
  const sessions: SessionLink[] = [];
  const opened = Promise.withResolvers<void>();
  await uplink.start({
    onConnected: () => {},
    onSession(session) {
      sessions.push(session);
      if (sessions.length === 4) opened.resolve();
    },
  });
  const first = Promise.withResolvers<Uint8Array>();
  afterAnswer = (message) => first.resolve(message);
  const clock = new VirtualClock();
  const idleWindow = { deadline: 0 };
  const pending: Promise<void>[] = [];
  try {
    const peer = await answered.promise;
    for (const id of [1, 2, 3, 4]) peer.send(encodeOpen(id));
    await opened.promise;
    const pipes = sessions.map(
      (session) =>
        new OutputCoalescer(
          (bytes) => {
            const sent = session.send(bytes);
            pending.push(sent);
            return sent;
          },
          { idleWindow, now: clock.now, schedule: clock.schedule, cancel: clock.cancel },
        ),
    );
    await clock.advance(INTERACTIVE_WINDOW_MS);
    await pipes.reduce(async (previous, pipe, index) => {
      await previous;
      await pipe.push(Uint8Array.of(index + 1));
      await clock.advance(10);
    }, Promise.resolve());
    await clock.advance(IDLE_COALESCE_WINDOW_MS - 40);
    expect(pending).toHaveLength(4);
    await Promise.all(pending);
    const message = await first.promise;
    expect(decodeMux(message).type).toBe(MuxType.Batch);
    expect(decodeBatch(message.subarray(MUX_HEADER_BYTES))).toEqual(
      sessions.map((session, index) => encodeData(session.sessionId, Uint8Array.of(index + 1))),
    );
  } finally {
    afterAnswer = () => {};
    await uplink.stop();
  }
});
