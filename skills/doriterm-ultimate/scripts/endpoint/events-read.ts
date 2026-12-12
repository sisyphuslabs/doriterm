import type { EndpointReply, EventsReadRequest } from "../src/bunshin/wire.ts";
import { pause, type Clock } from "./clock.ts";
import type { EventLog, EventPage } from "./events-log.ts";

export const EVENTS_READ_MAX = 256;

const replyOf = (page: EventPage): EndpointReply => ({
  ok: true,
  kind: "events.read",
  head: page.head,
  gap: page.gap,
  events: page.events,
});

/**
 * Answers `events.read`: at once when there is something after the cursor (or a gap), else when
 * the next event lands or `waitMs` runs out. `waiting()` counts the calls parked here, so a worker
 * that waits to be idle does not wait for a long poll.
 */
export const eventsReader = (log: EventLog, clock: Clock) => {
  let parked = 0;

  const read = async (request: EventsReadRequest): Promise<EndpointReply> => {
    const limit = Math.min(Math.max(request.limit, 1), EVENTS_READ_MAX);
    const { afterSeq } = request;
    if (afterSeq === undefined) return replyOf({ head: log.head(), gap: false, events: [] });
    const first = log.read(afterSeq, limit);
    if (first.gap || first.events.length > 0 || request.waitMs <= 0) return replyOf(first);
    const woken = Promise.withResolvers<void>();
    const quiet = log.onAppend(woken.resolve);
    const timer = pause(clock, request.waitMs);
    parked += 1;
    try {
      await Promise.race([woken.promise, timer.done]);
    } finally {
      parked -= 1;
      quiet();
      timer.cancel();
    }
    return replyOf(log.read(afterSeq, limit));
  };

  return { read, waiting: (): number => parked };
};

export type EventsReader = ReturnType<typeof eventsReader>;
