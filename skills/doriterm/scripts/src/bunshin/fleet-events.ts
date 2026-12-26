import { CapabilityUnavailableError } from "./errors.ts";
import type { Executor } from "./executor.ts";
import type { Schedule } from "../schedule.ts";
import { rosterWatch } from "./fleet-events-devices.ts";
import { machineFeed } from "./fleet-events-machine.ts";
import { parseFleetEventOptions, type FleetEventOptions } from "./fleet-events-options.ts";
import {
  CLIENT_EVENT_QUEUE_LIMIT,
  eventSink,
  type FleetEventDraft,
  type FleetEventSource,
} from "./fleet-events-sink.ts";
import type { Roster, Seat } from "./roster.ts";
import type { LoggedTopic } from "./wire.ts";

export type { FleetEventOptions, FleetEventTopic } from "./fleet-events-options.ts";
export { FleetEventsError } from "./fleet-events-options.ts";
export type { FleetEvent, FleetEventSource } from "./fleet-events-sink.ts";

export type FleetEventsDeps = {
  readonly roster: Pick<Roster, "seats" | "remoteOf">;
  readonly executor: Executor;
  readonly schedule: Schedule;
  readonly now: () => number;
  readonly report: (error: unknown) => void;
  /** Each iterator's queue bound; bunshin's is 1000. */
  readonly queueLimit?: number;
  readonly pollMs?: number;
  readonly devicePollMs?: number;
};

const noExecutor = (alias: string): CapabilityUnavailableError =>
  new CapabilityUnavailableError(
    `events:${alias}`,
    "job and message events come from the executor, which runs only where Bun 1.5 or newer is installed; this machine sends none",
  );

const closeAll = (callbacks: readonly (() => void)[]): void => {
  const errors: unknown[] = [];
  for (const close of callbacks) {
    try {
      close();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, "Failed to close fleet subscriptions");
};

/**
 * bunshin's events(): `device` from the roster as this client sees it, `job` and `message` from
 * each executor's event log. A machine without the executor sends no job or message events, and
 * says so once through `report`.
 */
export const fleetEvents = (deps: FleetEventsDeps) => {
  const sources = new Set<() => void>();
  // Every source of this client reads a machine through one feed: a poll holds one of the few
  // execs its core runs at once.
  const machines = new Map<string, ReturnType<typeof machineFeed>>();
  let closed = false;

  const feedOf = (seat: Seat): ReturnType<typeof machineFeed> => {
    // A renamed machine is reached by its new name, and its old one may be another's.
    const key = JSON.stringify([seat.id, seat.on]);
    const known = machines.get(key);
    if (known !== undefined) return known;
    const feed = machineFeed({
      machineId: seat.id,
      transport: deps.executor.transportFor(deps.roster.remoteOf(seat), seat.id),
      schedule: deps.schedule,
      report: deps.report,
      onEnd: () => machines.delete(key),
      ...(deps.pollMs === undefined ? {} : { pollMs: deps.pollMs }),
    });
    machines.set(key, feed);
    return feed;
  };

  const events = (options: FleetEventOptions): FleetEventSource => {
    const { topics, machineIds } = parseFleetEventOptions(options);
    const logged = new Set<LoggedTopic>([...topics].filter((topic) => topic !== "device"));
    const wanted = (machineId: string): boolean =>
      machineIds === undefined || machineIds.has(machineId);
    const cursors = new Map<string, number>();
    const feeds = new Map<
      string,
      { readonly on: string | undefined; readonly leave: () => void }
    >();
    const told = new Set<string>();
    let watch: { readonly stop: () => void } | undefined;
    let generation = 0;

    const push = (draft: FleetEventDraft): void => sink.push(draft);
    const tell = (seat: Seat): void => {
      if (told.has(seat.id)) return;
      told.add(seat.id);
      deps.report(noExecutor(seat.alias));
    };

    const follow = (seat: Seat, epoch: number): void => {
      if (generation !== epoch) return;
      if (feeds.has(seat.id) || told.has(seat.id)) return;
      if (!deps.executor.serves(seat.id)) return tell(seat);
      const feed = feedOf(seat);
      if (generation !== epoch) return;
      const leave = feed.join(
        {
          topics: logged,
          push,
          onCursor: (seq) => cursors.set(seat.id, seq),
          onNoExecutor: () => {
            deps.executor.markWithoutBun(seat.id);
            feeds.delete(seat.id);
            tell(seat);
          },
        },
        cursors.get(seat.id),
      );
      if (generation === epoch) feeds.set(seat.id, { on: seat.on, leave });
      else leave();
    };

    const onSeats = (seats: readonly Seat[], epoch: number): void => {
      if (generation !== epoch) return;
      if (logged.size === 0) return;
      const errors: unknown[] = [];
      const online = new Map(
        seats.filter((seat) => seat.online).map((seat) => [seat.id, { on: seat.on }]),
      );
      for (const [id, { on, leave }] of feeds) {
        if (generation !== epoch) break;
        const seat = online.get(id);
        if (seat !== undefined && seat.on === on) continue;
        feeds.delete(id);
        try {
          leave();
        } catch (error) {
          errors.push(error);
        }
      }
      for (const seat of seats) {
        if (generation !== epoch) break;
        if (seat.online && wanted(seat.id)) {
          try {
            follow(seat, epoch);
          } catch (error) {
            errors.push(error);
          }
        }
      }
      if (errors.length === 1) deps.report(errors[0]);
      else if (errors.length > 1) {
        deps.report(new AggregateError(errors, "Failed to reconcile fleet subscriptions"));
      }
    };

    const stop = (): void => {
      generation += 1;
      const active = [...feeds.values()].map(({ leave }) => leave);
      if (watch !== undefined) active.unshift(watch.stop);
      watch = undefined;
      feeds.clear();
      closeAll(active);
    };

    const sink = eventSink({
      limit: deps.queueLimit ?? CLIENT_EVENT_QUEUE_LIMIT,
      report: deps.report,
      onActive: () => {
        if (closed) {
          sink.close();
          return;
        }
        sources.add(sink.close);
        const epoch = ++generation;
        const active = rosterWatch({
          seats: deps.roster.seats,
          schedule: deps.schedule,
          onSeats: (seats) => onSeats(seats, epoch),
          onChange: (change) => {
            if (generation !== epoch) return;
            if (!topics.has("device") || !wanted(change.machineId)) return;
            push({
              topic: "device",
              at: deps.now(),
              machineId: change.machineId,
              payload: change.payload,
            });
          },
          report: deps.report,
          onScheduleFailure: () => sink.close(),
          ...(deps.devicePollMs === undefined ? {} : { intervalMs: deps.devicePollMs }),
        });
        if (generation === epoch) watch = active;
        else active.stop();
      },
      onIdle: () => {
        sources.delete(sink.close);
        stop();
      },
    });
    if (closed) sink.close();
    return sink.source;
  };

  return {
    events,
    close: (): void => {
      closed = true;
      const active = [...sources];
      sources.clear();
      closeAll(active);
    },
  };
};
