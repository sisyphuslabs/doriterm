import { describe, expect, test } from "bun:test";
import { rosterWatch } from "../src/bunshin/fleet-events-devices.ts";
import { machineFeed } from "../src/bunshin/fleet-events-machine.ts";
import { eventSink } from "../src/bunshin/fleet-events-sink.ts";
import type { Seat } from "../src/bunshin/roster.ts";
import type { EndpointReply } from "../src/bunshin/wire.ts";

describe("fleet event disposal races", () => {
  test("registration failure closes before reporting and keeps a cleanup failure", async () => {
    const scheduleFailure = new Error("schedule");
    const cleanupFailure = new Error("cleanup");
    const reported = Promise.withResolvers<unknown>();
    const order: string[] = [];
    rosterWatch({
      seats: async () => [],
      onSeats: () => undefined,
      onChange: () => undefined,
      schedule: () => {
        throw scheduleFailure;
      },
      onScheduleFailure: () => {
        order.push("closed");
        throw cleanupFailure;
      },
      report: (error) => {
        order.push("reported");
        reported.resolve(error);
      },
    });
    const error = await reported.promise;
    expect(order).toEqual(["closed", "reported"]);
    expect(error instanceof AggregateError ? error.errors : []).toEqual([
      scheduleFailure,
      cleanupFailure,
    ]);
  });

  test.each(["source", "iterator"] as const)(
    "%s disposal rejects asynchronously when cleanup throws",
    async (kind) => {
      const failure = new Error("cancel");
      const sink = eventSink({
        limit: 1,
        onActive: () => undefined,
        onIdle: () => {
          throw failure;
        },
        report: (error) => {
          throw error;
        },
      });
      const iterator = sink.source[Symbol.asyncIterator]();
      const dispose = kind === "source" ? sink.source : iterator;
      const result = Promise.resolve(dispose[Symbol.asyncDispose]()).catch(
        (error: unknown) => error,
      );
      expect(await result).toBe(failure);
    },
  );

  test("a stop during timer registration cancels the newly registered timer", async () => {
    const scheduled = Promise.withResolvers<void>();
    let active = false;
    const watch = rosterWatch({
      seats: async () => [],
      onSeats: () => undefined,
      onChange: () => undefined,
      report: (error) => {
        throw error;
      },
      schedule: () => {
        active = true;
        watch.stop();
        scheduled.resolve();
        return () => {
          active = false;
        };
      },
    });
    await scheduled.promise;
    expect(active).toBe(false);
  });

  test("a reentrant timer cancellation failure reaches the error reporter", async () => {
    const failure = new Error("cancel");
    const reported = Promise.withResolvers<unknown>();
    const errors: unknown[] = [];
    const watch = rosterWatch({
      seats: async () => [],
      onSeats: () => undefined,
      onChange: () => undefined,
      report: (error) => {
        errors.push(error);
        reported.resolve(error);
      },
      schedule: () => {
        watch.stop();
        return () => {
          throw failure;
        };
      },
    });
    expect(await reported.promise).toBe(failure);
    expect(errors).toEqual([failure]);
  });

  test("stopping inside a device callback prevents the same tick from starting feeds", async () => {
    const seat: Seat = { id: "a", alias: "a", on: "a", online: true, version: "1", via: true };
    let online = true;
    let feedUpdates = 0;
    let tick: () => void = () => undefined;
    const armed = Promise.withResolvers<void>();
    const changed = Promise.withResolvers<void>();
    const watch = rosterWatch({
      seats: async () => [{ ...seat, online }],
      schedule: (_ms, fire) => {
        tick = fire;
        armed.resolve();
        return () => undefined;
      },
      onSeats: () => {
        feedUpdates += 1;
      },
      onChange: () => {
        watch.stop();
        changed.resolve();
      },
      report: (error) => {
        throw error;
      },
    });
    await armed.promise;
    online = false;
    tick();
    await changed.promise;
    expect(feedUpdates).toBe(1);
  });

  test.each(["iterator", "source"] as const)(
    "a %s disposed after push settles a pending read as done",
    async (kind) => {
      const sink = eventSink({
        limit: 4,
        onActive: () => undefined,
        onIdle: () => undefined,
        report: (error) => {
          throw error;
        },
      });
      const iterator = sink.source[Symbol.asyncIterator]();
      const pending = iterator.next();
      sink.push({ topic: "job", at: 0, payload: "late" });
      if (kind === "iterator") await iterator[Symbol.asyncDispose]();
      else await sink.source[Symbol.asyncDispose]();
      expect(await pending).toEqual({ done: true, value: undefined });
      sink.close();
    },
  );

  test("an initial head reply after stop cannot publish an old cursor or another read", async () => {
    const reply = Promise.withResolvers<EndpointReply>();
    let cursor = 9;
    let calls = 0;
    let signal: AbortSignal | undefined;
    const leave = machineFeed({
      machineId: "a",
      transport: (_request, abort) => {
        calls += 1;
        signal = abort;
        return reply.promise;
      },
      schedule: () => () => undefined,
      onEnd: () => undefined,
      report: (error) => {
        throw error;
      },
    }).join(
      {
        topics: new Set(["job"]),
        push: () => undefined,
        onCursor: (value) => {
          cursor = value;
        },
        onNoExecutor: () => undefined,
      },
      undefined,
    );
    leave();
    reply.resolve({ ok: true, kind: "events.read", head: 1, gap: false, events: [] });
    await new Promise(setImmediate);
    expect([cursor, calls, signal?.aborted]).toEqual([9, 1, true]);
  });

  test("stopping in a listener checkpoints only the event it actually received", async () => {
    const seen: unknown[] = [];
    let cursor = 0;
    const delivered = Promise.withResolvers<void>();
    const leave = machineFeed({
      machineId: "a",
      onEnd: () => undefined,
      transport: async () => ({
        ok: true,
        kind: "events.read",
        head: 2,
        gap: false,
        events: [
          { topic: "job", seq: 1, at: 0, payload: "first" },
          { topic: "job", seq: 2, at: 0, payload: "second" },
        ],
      }),
      schedule: () => () => undefined,
      report: (error) => {
        throw error;
      },
    }).join(
      {
        topics: new Set(["job"]),
        push: (event) => {
          seen.push(event.payload);
          leave();
          delivered.resolve();
        },
        onCursor: (value) => {
          cursor = value;
        },
        onNoExecutor: () => undefined,
      },
      0,
    );
    await delivered.promise;
    expect([seen, cursor]).toEqual([["first"], 1]);
  });
});
