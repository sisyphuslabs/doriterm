import { describe, expect, test } from "bun:test";
import { parseEndpointReply } from "../src/bunshin/endpoint-reply.ts";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { artifactStore } from "../endpoint/artifacts.ts";
import { dispatcher } from "../endpoint/dispatch.ts";
import type { Handlers } from "../endpoint/handlers.ts";
import { openEventLog } from "../endpoint/events-log.ts";
import { jobPublisher, withMessageEvents } from "../endpoint/events-publish.ts";
import { eventsReader } from "../endpoint/events-read.ts";
import { ledger } from "../endpoint/ledger.ts";
import { restartGate } from "../endpoint/restart.ts";
import { openStore } from "../endpoint/store.ts";
import {
  freshPaths,
  invokeRequest,
  line,
  MACHINE,
  rig,
  rigTokens,
  table,
  virtualClock,
} from "./support/endpoint-rig.ts";

const read = (afterSeq: number | undefined, waitMs = 0) => ({
  kind: "events.read",
  wire: WIRE_VERSION,
  ...(afterSeq === undefined ? {} : { afterSeq }),
  limit: 50,
  waitMs,
});

/** A worker's dispatch with its event log wired the way worker.ts wires it. */
const eventRig = (handlers: Handlers) => {
  const paths = freshPaths();
  const time = virtualClock();
  const store = openStore(paths.store);
  const log = openEventLog(paths.store, time.clock);
  const artifacts = artifactStore(paths.state);
  const book = ledger({
    store,
    artifacts,
    clock: time.clock,
    machineId: MACHINE,
    onSettled: jobPublisher(store, log, MACHINE),
  });
  const restart = restartGate({
    pid: 1,
    execPath: process.execPath,
    platform: process.platform,
    statOf: () => ({ isFile: () => true, mode: 0o755 }),
    clock: time.clock,
    leave: () => undefined,
  });
  const { tokens, revocations } = rigTokens(paths, time.clock);
  const dispatch = dispatcher({
    ledger: book,
    tokens,
    artifacts,
    handlers: withMessageEvents(handlers, log, MACHINE),
    restart,
    worker: { pid: 1, tree: "test", wire: WIRE_VERSION, startedAtMs: 0, machineId: MACHINE },
    events: eventsReader(log, time.clock),
  });
  return { log, time, dispatch, close: () => (log.close(), revocations.close(), store.close()) };
};

describe("the endpoint's event log", () => {
  test("numbers events per machine, keeps the newest `cap`, and marks a cursor that fell out as gap", () => {
    const { clock, advance } = virtualClock(5_000);
    const path = freshPaths().store;
    const log = openEventLog(path, clock, 3);
    for (let at = 1; at <= 5; at += 1) {
      advance(10);
      log.append("job", { n: at });
    }
    expect(log.head()).toBe(5);
    expect(log.read(2, 10)).toMatchObject({
      gap: false,
      events: [{ seq: 3 }, { seq: 4 }, { seq: 5 }],
    });
    const fell = log.read(1, 10);
    expect(fell.gap).toBe(true);
    expect(fell.events.map((event) => [event.seq, event.at, event.payload])).toEqual([
      [3, 5_030, { n: 3 }],
      [4, 5_040, { n: 4 }],
      [5, 5_050, { n: 5 }],
    ]);
    expect(log.read(5, 10)).toEqual({ head: 5, gap: false, events: [] });
    log.close();
    const again = openEventLog(path, clock, 3);
    expect(again.append("message", {})).toBe(6);
    expect(again.read(9, 10)).toMatchObject({
      gap: true,
      events: [{ seq: 4 }, { seq: 5 }, { seq: 6 }],
    });
    again.close();
  });
});

describe("what the endpoint publishes", () => {
  test("a settled request publishes exactly one job event with its opId and machineId", async () => {
    const parts = eventRig(
      table({ work: async () => "ok", broken: () => Promise.reject(new Error("no")) }),
    );
    const done = invokeRequest({ waitMs: 1000 });
    await parts.dispatch(line(done));
    await parts.dispatch(line({ ...done, requestId: invokeRequest().requestId }));
    const failed = invokeRequest({ op: "broken", opSeq: 1, waitMs: 1000 });
    await parts.dispatch(line(failed));
    expect(parts.log.read(0, 10).events.map((event) => [event.topic, event.payload])).toEqual([
      ["job", { opId: done.opId, machineId: MACHINE, outcome: "completed" }],
      ["job", { opId: failed.opId, machineId: MACHINE, outcome: "failed" }],
    ]);
    parts.close();
  });

  test("an accepted mesh.message publishes one message event in bunshin's payload", async () => {
    const parts = eventRig(
      table({ "mesh.message": async () => ({ accepted: true, seq: 7, inboxPath: "/inbox" }) }),
    );
    const sent = invokeRequest({
      op: "mesh.message",
      args: { topic: "build", body: 1 },
      waitMs: 1000,
    });
    await parts.dispatch(line(sent));
    const topics = parts.log.read(0, 10).events.map((event) => [event.topic, event.payload]);
    expect(topics.filter(([topic]) => topic === "message")).toEqual([
      ["message", { machineId: MACHINE, topic: "build", seq: 7, requesterSession: "" }],
    ]);
    parts.close();
  });
});

describe("events.read over the wire", () => {
  test("answers the head, then the events after a cursor, and parses back on the client", async () => {
    const parts = eventRig(table({}));
    parts.log.append("job", { a: 1 });
    const head = await parts.dispatch(line(read(undefined)));
    expect(head.reply).toEqual({ ok: true, kind: "events.read", head: 1, gap: false, events: [] });
    parts.log.append("message", { b: 2 });
    const { reply } = await parts.dispatch(line(read(1)));
    expect(parseEndpointReply(JSON.parse(JSON.stringify(reply)))).toEqual(reply);
    const past = (await parts.dispatch(line(read(9)))).reply;
    expect(past).toMatchObject({ gap: true, events: [{ seq: 1 }, { seq: 2 }] });
    expect(parseEndpointReply(JSON.parse(JSON.stringify(past)))).toEqual(past);
    expect(reply).toMatchObject({
      head: 2,
      events: [{ seq: 2, topic: "message", payload: { b: 2 } }],
    });
    parts.close();
  });

  test("a read with nothing after its cursor waits for the next event, or answers none at waitMs", async () => {
    const parts = eventRig(table({}));
    const reader = eventsReader(parts.log, parts.time.clock);
    const woken = reader.read({
      kind: "events.read",
      wire: WIRE_VERSION,
      afterSeq: 0,
      limit: 5,
      waitMs: 1000,
    });
    expect(reader.waiting()).toBe(1);
    parts.log.append("job", { now: true });
    expect(await woken).toMatchObject({ events: [{ seq: 1 }] });
    const quiet = reader.read({
      kind: "events.read",
      wire: WIRE_VERSION,
      afterSeq: 1,
      limit: 5,
      waitMs: 1000,
    });
    parts.time.advance(1000);
    expect(await quiet).toMatchObject({ gap: false, events: [] });
    expect(reader.waiting()).toBe(0);
    parts.close();
  });

  test("a bad field is malformed_request, and an endpoint without a log refuses the kind", async () => {
    const parts = eventRig(table({}));
    for (const bad of [
      { ...read(0), limit: -1 },
      { ...read(0), afterSeq: 1.5 },
    ]) {
      expect((await parts.dispatch(line(bad))).reply).toMatchObject({
        ok: false,
        error: { code: "malformed_request" },
      });
    }
    parts.close();
    const bare = rig(table({}));
    expect((await bare.dispatch(line(read(0)))).reply).toMatchObject({
      ok: false,
      error: { code: "unsupported_capability" },
    });
  });
});
