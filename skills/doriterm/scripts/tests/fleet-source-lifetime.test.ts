import { describe, expect, test } from "bun:test";
import { executorFleet } from "../src/bunshin/executor.ts";
import { fleetEvents } from "../src/bunshin/fleet-events.ts";
import { roster } from "../src/bunshin/roster.ts";
import { hcClient } from "../src/hc/client.ts";
import { fakeEndpoint } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";
import type { EndpointReply } from "../src/bunshin/wire.ts";

describe("fleet source ownership", () => {
  test("an offline feed with a failing cancel neither skips its sibling nor blocks reconnection", async () => {
    const core = localCore();
    const fleet = roster(hcClient(core.rpc));
    let online = true;
    let polls = 0;
    const signals: AbortSignal[] = [];
    let deviceTick: () => void = () => undefined;
    const retrying = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<EndpointReply>();
    const cancelFailure = new Error("cancel");
    const feed = fleetEvents({
      roster: {
        remoteOf: fleet.remoteOf,
        seats: async () => (await fleet.seats()).map((seat) => ({ ...seat, online })),
      },
      executor: executorFleet({
        mode: "auto",
        now: () => 0,
        factory: () => async (_request, signal) => {
          if (signal !== undefined) signals.push(signal);
          polls += 1;
          if (polls === 1) throw new Error("read");
          return pending.promise;
        },
      }),
      now: () => 0,
      schedule: (ms, fire) => {
        if (ms === 1_000) {
          retrying.resolve();
          return () => {
            throw cancelFailure;
          };
        }
        deviceTick = fire;
        return () => undefined;
      },
      report: (error) => {
        if (error === cancelFailure) cancelled.resolve();
      },
    });
    const source = feed.events({ topics: ["job"], machineIds: ["core-self", "core-box"] });
    const stop = source.subscribe(() => undefined);
    await retrying.promise;
    online = false;
    deviceTick();
    await cancelled.promise;
    // The first read had failed already; the other was parked and is ended.
    expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
    online = true;
    deviceTick();
    await new Promise(setImmediate);
    expect(polls).toBe(4);
    stop();
    feed.close();
    pending.resolve({ ok: true, kind: "events.read", head: 0, gap: false, events: [] });
  });

  test("failed timer registration reports the failure and ends pending source readers", async () => {
    const core = localCore();
    const failure = new Error("schedule");
    const errors: unknown[] = [];
    const feed = fleetEvents({
      roster: roster(hcClient(core.rpc)),
      executor: executorFleet({
        mode: "off",
        now: () => 0,
        factory: () => fakeEndpoint("x").transport,
      }),
      now: () => 0,
      schedule: () => {
        throw failure;
      },
      report: (error) => {
        errors.push(error);
      },
    });
    const source = feed.events({ topics: ["device"] });
    const pending = source[Symbol.asyncIterator]().next();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(errors).toEqual([failure]);
    feed.close();
  });

  test("a factory that disposes the source cannot send the first poll", async () => {
    const core = localCore();
    const endpoint = fakeEndpoint("core-box");
    const feed = fleetEvents({
      roster: roster(hcClient(core.rpc)),
      executor: executorFleet({
        mode: "auto",
        now: () => 0,
        factory: () => {
          void source[Symbol.asyncDispose]();
          return endpoint.transport;
        },
      }),
      now: () => 0,
      schedule: () => () => undefined,
      report: (error) => {
        throw error;
      },
    });
    const source = feed.events({ topics: ["job"], machineIds: ["core-box"] });
    const pending = source[Symbol.asyncIterator]().next();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(endpoint.events.reads).toEqual([]);
    feed.close();
  });

  test("disposal from the error hook prevents reconciliation from opening later feeds", async () => {
    const core = localCore([{ name: "a" }, { name: "b" }]);
    const endpoint = fakeEndpoint("core-b");
    const executor = executorFleet({
      mode: "auto",
      now: () => 0,
      factory: () => endpoint.transport,
    });
    executor.markWithoutBun("core-a");
    const reported = Promise.withResolvers<void>();
    const feed = fleetEvents({
      roster: roster(hcClient(core.rpc)),
      executor,
      now: () => 0,
      schedule: () => () => undefined,
      report: () => {
        void source[Symbol.asyncDispose]();
        reported.resolve();
      },
    });
    const source = feed.events({ topics: ["job"], machineIds: ["core-a", "core-b"] });
    const iterator = source[Symbol.asyncIterator]();
    const pending = iterator.next();
    await reported.promise;
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(endpoint.events.reads).toEqual([]);
    feed.close();
  });

  test("one throwing cancel still closes every source and settles their readers", async () => {
    const core = localCore();
    const scheduled = Promise.withResolvers<void>();
    let timers = 0;
    let cancelled = 0;
    const feed = fleetEvents({
      roster: roster(hcClient(core.rpc)),
      executor: executorFleet({
        mode: "off",
        now: () => 0,
        factory: () => fakeEndpoint("x").transport,
      }),
      now: () => 0,
      schedule: () => {
        const index = ++timers;
        if (timers === 2) scheduled.resolve();
        return () => {
          cancelled += 1;
          if (index === 1) throw new Error("cancel failed");
        };
      },
      report: (error) => {
        throw error;
      },
    });
    const first = feed.events({ topics: ["device"] })[Symbol.asyncIterator]();
    const second = feed.events({ topics: ["device"] })[Symbol.asyncIterator]();
    const pending = [first.next(), second.next()];
    await scheduled.promise;
    expect(() => feed.close()).toThrow(AggregateError);
    expect(await Promise.all(pending)).toEqual([
      { done: true, value: undefined },
      { done: true, value: undefined },
    ]);
    expect(cancelled).toBe(2);
  });

  test("an idle source cannot restart after its client closes", async () => {
    const core = localCore();
    const endpoint = fakeEndpoint("x");
    const feed = fleetEvents({
      roster: roster(hcClient(core.rpc)),
      executor: executorFleet({ mode: "auto", now: () => 0, factory: () => endpoint.transport }),
      now: () => 0,
      schedule: () => () => undefined,
      report: (error) => {
        throw error;
      },
    });
    const source = feed.events({ topics: ["job"] });
    feed.close();
    const iterator = source[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(endpoint.events.reads).toEqual([]);
  });
});
