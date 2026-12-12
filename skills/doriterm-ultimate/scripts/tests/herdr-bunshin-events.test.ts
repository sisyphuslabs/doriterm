import { describe, expect, test } from "bun:test";
import { CapabilityUnavailableError } from "../src/bunshin/errors.ts";
import { executorFleet, type ExecutorMode } from "../src/bunshin/executor.ts";
import type { Schedule } from "../src/bunshin/fanout.ts";
import {
  fleetEvents,
  FleetEventsError,
  type FleetEvent,
  type FleetEventOptions,
} from "../src/bunshin/fleet-events.ts";
import { roster } from "../src/bunshin/roster.ts";
import { hcClient } from "../src/hc/client.ts";
import { fakeEndpoint } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";
import { eventSink } from "../src/bunshin/fleet-events-sink.ts";

const A = "core-a";
const B = "core-b";

/** Timers that fire only when the test says so. */
const handSchedule = () => {
  const timers = new Set<() => void>();
  const schedule: Schedule = (_ms, fire) => {
    timers.add(fire);
    return () => timers.delete(fire);
  };
  const fire = (): void => {
    const due = [...timers];
    timers.clear();
    for (const each of due) each();
  };
  return { schedule, fire, pending: () => timers.size };
};

const fleetRig = (options: { readonly mode?: ExecutorMode; readonly queueLimit?: number } = {}) => {
  const core = localCore([{ name: "a" }, { name: "b" }]);
  const endpoints = new Map(["core-self", A, B].map((id) => [id, fakeEndpoint(id)]));
  const offline = new Set<string>();
  const hand = handSchedule();
  const reported: unknown[] = [];
  const firstReport = Promise.withResolvers<void>();
  const fleet = roster(hcClient(core.rpc));
  const feed = fleetEvents({
    roster: {
      remoteOf: fleet.remoteOf,
      seats: async () =>
        (await fleet.seats()).map((seat) =>
          offline.has(seat.id) ? { ...seat, online: false } : seat,
        ),
    },
    executor: executorFleet({
      mode: options.mode ?? "auto",
      factory: (_remote, id) => endpoints.get(id)?.transport ?? fakeEndpoint(id).transport,
      now: () => 0,
    }),
    schedule: hand.schedule,
    now: () => 42,
    report: (error) => {
      reported.push(error);
      firstReport.resolve();
    },
    ...(options.queueLimit === undefined ? {} : { queueLimit: options.queueLimit }),
  });
  const log = (id: string) => {
    const endpoint = endpoints.get(id);
    if (endpoint === undefined) throw new Error(`no endpoint ${id}`);
    return endpoint.events;
  };
  const polls = (id: string): number =>
    log(id).reads.filter((read) => read.afterSeq !== undefined).length;
  /** Resolves once `id` has received `n` long polls in all. */
  const polled = async (id: string, n: number): Promise<void> => {
    while (polls(id) < n) await log(id).nextRead();
  };
  return { feed, log, polls, polled, offline, hand, reported, firstReport: firstReport.promise };
};

const collect = (events: ReturnType<ReturnType<typeof fleetRig>["feed"]["events"]>, n: number) => {
  const seen: FleetEvent[] = [];
  const full = Promise.withResolvers<readonly FleetEvent[]>();
  const stop = events.subscribe((event) => {
    seen.push(event);
    if (seen.length === n) full.resolve(seen);
  });
  return { seen, full: full.promise, stop };
};

describe("events options (bunshin fleet-events.ts:40-64)", () => {
  test("are refused with FleetEventsError before anything is read", () => {
    const { feed, polls } = fleetRig();
    const refused = (options: unknown) => () => Reflect.apply(feed.events, undefined, [options]);
    expect(refused({ topics: [] })).toThrow(
      new FleetEventsError("events topics must be a non-empty array of device, job, or message"),
    );
    expect(refused({ topics: ["terminal"] })).toThrow(
      new FleetEventsError("invalid_topic: terminal"),
    );
    expect(refused({ topics: ["job"], machineIds: [1] })).toThrow(
      new FleetEventsError("events machineIds must be an array of strings"),
    );
    expect(polls(A)).toBe(0);
  });
});

describe("job and message events from each executor's log", () => {
  test("disposing one source stops only its polls and ends pending iterator reads", async () => {
    const rig = fleetRig();
    const first = rig.feed.events({ topics: ["job"], machineIds: [A] });
    const iterator = first[Symbol.asyncIterator]();
    const pending = iterator.next();
    const other = collect(rig.feed.events({ topics: ["job"], machineIds: [B] }), 1);
    await rig.polled(A, 1);
    await rig.polled(B, 1);
    {
      await using source = first;
      void source;
    }
    expect(await pending).toEqual({ done: true, value: undefined });
    rig.log(A).release();
    rig.log(B).publish("job", { retained: true });
    expect((await other.full)[0]?.payload).toEqual({ retained: true });
    expect(rig.polls(A)).toBe(1);
    other.stop();
    rig.feed.close();
  });

  test("disposing an iterator drops queued events without closing sibling consumers", async () => {
    const observed: FleetEvent[] = [];
    const sink = eventSink({
      limit: 4,
      onActive: () => undefined,
      onIdle: () => undefined,
      report: (error) => {
        throw error;
      },
    });
    const iterator = sink.source[Symbol.asyncIterator]();
    const stop = sink.source.subscribe((event) => observed.push(event));
    sink.push({ topic: "job", at: 0, payload: "queued" });
    await iterator[Symbol.asyncDispose]();
    sink.push({ topic: "job", at: 1, payload: "later" });

    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(observed.map((event) => event.payload)).toEqual(["queued", "later"]);
    stop();
    sink.close();
  });

  test("disposing the bunshin client ends pending consumers without opening more polls", async () => {
    const { bunshin } = localCore();
    const source = bunshin.events({ topics: ["device"] });
    const iterator = source[Symbol.asyncIterator]();
    const pending = iterator.next();
    {
      await using client = bunshin;
      void client;
    }
    expect(await pending).toEqual({ done: true, value: undefined });
    await bunshin.close();
    const after = bunshin.events({ topics: ["device"] })[Symbol.asyncIterator]();
    expect(await after.next()).toEqual({ done: true, value: undefined });
  });

  test("two machines: every event carries its machine, and machineIds leaves the others out", async () => {
    const rig = fleetRig();
    const options: FleetEventOptions = { topics: ["job", "message"] };
    const all = collect(rig.feed.events(options), 3);
    const onlyA = collect(rig.feed.events({ ...options, machineIds: [A] }), 2);
    await rig.polled(A, 2);
    await rig.polled(B, 1);
    rig.log(A).publish("job", { opId: "op-a", machineId: A, outcome: "completed" });
    rig.log(B).publish("job", { opId: "op-b", machineId: B, outcome: "completed" });
    rig.log(A).publish("message", { machineId: A, topic: "t", seq: 1, requesterSession: "" });
    const rows = (await all.full).map((event) => [event.topic, event.machineId, event.payload]);
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual(["job", A, { opId: "op-a", machineId: A, outcome: "completed" }]);
    expect(rows).toContainEqual(["job", B, { opId: "op-b", machineId: B, outcome: "completed" }]);
    expect((await all.full).map((event) => event.seq)).toEqual([1, 2, 3]);
    expect((await onlyA.full).map((event) => [event.topic, event.machineId, event.at])).toEqual([
      ["job", A, 1_000_000],
      ["message", A, 1_000_000],
    ]);
    all.stop();
    onlyA.stop();
  });

  test("a cursor that fell out of the machine's log marks the next event gap", async () => {
    const rig = fleetRig();
    const got = collect(rig.feed.events({ topics: ["job"], machineIds: [A] }), 1);
    await rig.polled(A, 1);
    for (const n of [1, 2, 3]) rig.log(A).publish("job", { n });
    rig.log(A).forget(2);
    expect(await got.full).toEqual([
      { topic: "job", seq: 1, at: 1_000_000, machineId: A, payload: { n: 3 }, gap: true },
    ]);
    expect(rig.log(B).reads).toEqual([]);
    got.stop();
  });

  test("an iterator whose queue overflows hands out the next event with gap, as bunshin's does", async () => {
    const rig = fleetRig({ queueLimit: 2 });
    const events = rig.feed.events({ topics: ["job"], machineIds: [A] });
    const iterator = events[Symbol.asyncIterator]();
    const counted = collect(events, 3);
    await rig.polled(A, 1);
    for (const n of [1, 2, 3]) rig.log(A).publish("job", { n });
    await counted.full;
    expect(await iterator.next()).toMatchObject({
      value: { seq: 2, payload: { n: 2 }, gap: true },
    });
    const last = await iterator.next();
    expect(last.value).toMatchObject({ seq: 3 });
    expect(last.value).not.toHaveProperty("gap");
    await iterator.return?.();
    counted.stop();
  });

  test("unsubscribing the last consumer ends the polls and the roster watch", async () => {
    const rig = fleetRig();
    const { stop } = collect(rig.feed.events({ topics: ["job"], machineIds: [A] }), 1);
    await rig.polled(A, 1);
    stop();
    rig.log(A).release();
    await new Promise(setImmediate);
    expect(rig.polls(A)).toBe(1);
    expect(rig.hand.pending()).toBe(0);
  });

  test("a machine without the executor sends none and says so once", async () => {
    const rig = fleetRig({ mode: "off" });
    const events = rig.feed.events({ topics: ["job"], machineIds: [A] });
    const stop = events.subscribe(() => undefined);
    await rig.firstReport;
    expect(rig.reported).toEqual([expect.any(CapabilityUnavailableError)]);
    expect(String(rig.reported[0])).toContain("events:a");
    expect(rig.polls(A)).toBe(0);
    stop();
  });
});

describe("device events from the roster", () => {
  test("a machine going offline is one device event in bunshin's shape, and its poll stops", async () => {
    const rig = fleetRig();
    const got = collect(rig.feed.events({ topics: ["device", "job"], machineIds: [B] }), 1);
    await rig.polled(B, 1);
    rig.offline.add(B);
    rig.hand.fire();
    expect(await got.full).toEqual([
      {
        topic: "device",
        seq: 1,
        at: 42,
        machineId: B,
        payload: { machineId: B, alias: "b", online: false },
      },
    ]);
    rig.log(B).release();
    await new Promise(setImmediate);
    expect(rig.polls(B)).toBe(1);
    got.stop();
  });
});
