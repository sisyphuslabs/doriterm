import { executorFleet, type ExecutorMode } from "../../src/bunshin/executor.ts";
import type { Schedule } from "../../src/schedule.ts";
import { fleetEvents, type FleetEvent } from "../../src/bunshin/fleet-events.ts";
import { roster } from "../../src/bunshin/roster.ts";
import { hcClient } from "../../src/hc/client.ts";
import { fakeEndpoint } from "./fake-endpoint.ts";
import { localCore } from "./local-core.ts";

export const A = "core-a";
export const B = "core-b";

/** Timers that fire only when the test says so. */
const handSchedule = () => {
  const timers = new Set<() => void>();
  const watchers: (() => void)[] = [];
  const schedule: Schedule = (_ms, fire) => {
    timers.add(fire);
    for (const notify of watchers.splice(0)) notify();
    return () => timers.delete(fire);
  };
  const fire = (): void => {
    const due = [...timers];
    timers.clear();
    for (const each of due) each();
  };
  /** Resolves once `n` timers wait: each source arms one after it followed its machines. */
  const armed = async (n: number): Promise<void> => {
    while (timers.size < n) await new Promise<void>((resolve) => watchers.push(resolve));
  };
  return { schedule, fire, armed, pending: () => timers.size };
};

export const fleetRig = (
  options: { readonly mode?: ExecutorMode; readonly queueLimit?: number } = {},
) => {
  const core = localCore([{ name: "a" }, { name: "b" }]);
  const endpoints = new Map(["core-self", A, B].map((id) => [id, fakeEndpoint(id)]));
  const offline = new Set<string>();
  const renamed = new Map<string, string>();
  const dialed: (readonly [string | undefined, string])[] = [];
  const hand = handSchedule();
  const signals = new Map<string, readonly AbortSignal[]>();
  const reported: unknown[] = [];
  const firstReport = Promise.withResolvers<void>();
  const fleet = roster(hcClient(core.rpc));
  const feed = fleetEvents({
    roster: {
      remoteOf: fleet.remoteOf,
      seats: async () =>
        (await fleet.seats()).map((seat) =>
          offline.has(seat.id)
            ? { ...seat, online: false }
            : { ...seat, on: renamed.get(seat.id) ?? seat.on },
        ),
    },
    executor: executorFleet({
      mode: options.mode ?? "auto",
      factory: (remote, id) => {
        dialed.push([remote.on, id]);
        const { transport } = endpoints.get(id) ?? fakeEndpoint(id);
        return (request, signal) => {
          if (signal !== undefined) signals.set(id, [...(signals.get(id) ?? []), signal]);
          return transport(request, signal);
        };
      },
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
  /** The signal of each read `id` was sent. */
  const signalsOf = (id: string): readonly AbortSignal[] => signals.get(id) ?? [];
  return {
    feed,
    log,
    polls,
    polled,
    signals: signalsOf,
    offline,
    renamed,
    /** The name and the core id each transport was made for. */
    dialed,
    hand,
    reported,
    firstReport: firstReport.promise,
  };
};

export const collect = (
  events: ReturnType<ReturnType<typeof fleetRig>["feed"]["events"]>,
  n: number,
) => {
  const seen: FleetEvent[] = [];
  const full = Promise.withResolvers<readonly FleetEvent[]>();
  const stop = events.subscribe((event) => {
    seen.push(event);
    if (seen.length === n) full.resolve(seen);
  });
  return { seen, full: full.promise, stop };
};
