import { expect, test } from "bun:test";
import { executorFleet } from "../src/bunshin/executor.ts";
import { fleetEvents } from "../src/bunshin/fleet-events.ts";
import { roster } from "../src/bunshin/roster.ts";
import type { EndpointReply } from "../src/bunshin/wire.ts";
import { hcClient } from "../src/hc/client.ts";
import { localCore } from "./support/local-core.ts";

test("reconciliation retains cleanup and construction failures while starting other machines", async () => {
  const core = localCore([{ name: "a" }, { name: "b" }, { name: "c" }]);
  const fleet = roster(hcClient(core.rpc));
  let phase = 0;
  let thirdReads = 0;
  let tick: () => void = () => undefined;
  const retrying = Promise.withResolvers<void>();
  const reported = Promise.withResolvers<unknown>();
  const pending = Promise.withResolvers<EndpointReply>();
  const cleanupFailure = new Error("cancel a");
  const constructionFailure = new Error("create b");
  const feed = fleetEvents({
    roster: {
      remoteOf: fleet.remoteOf,
      seats: async () =>
        (await fleet.seats()).map((seat) => ({
          ...seat,
          online: phase === 0 ? seat.id === "core-a" : ["core-b", "core-c"].includes(seat.id),
        })),
    },
    executor: executorFleet({
      mode: "auto",
      now: () => 0,
      factory: (_remote, id) => {
        if (id === "core-b") throw constructionFailure;
        return async () => {
          if (id === "core-a") throw new Error("read a");
          thirdReads += 1;
          return pending.promise;
        };
      },
    }),
    now: () => 0,
    schedule: (ms, fire) => {
      if (ms === 1_000) {
        retrying.resolve();
        return () => {
          throw cleanupFailure;
        };
      }
      tick = fire;
      return () => undefined;
    },
    report: (error) => {
      if (error instanceof AggregateError) reported.resolve(error);
    },
  });
  const source = feed.events({ topics: ["job"] });
  const stop = source.subscribe(() => undefined);
  await retrying.promise;
  phase = 1;
  tick();
  const error = await reported.promise;
  expect(error instanceof AggregateError ? error.errors : []).toEqual([
    cleanupFailure,
    constructionFailure,
  ]);
  expect(thirdReads).toBe(1);
  stop();
  feed.close();
  pending.resolve({ ok: true, kind: "events.read", head: 0, gap: false, events: [] });
});
