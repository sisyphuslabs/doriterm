import type {
  EndpointReply,
  EventsReadRequest,
  LoggedEvent,
  LoggedTopic,
} from "../../src/bunshin/wire.ts";

/**
 * A machine's event log in memory, answering events.read as the endpoint does. A read that finds
 * nothing after its cursor is held until the next publish or `release()`, never by a timer.
 */
export const fakeEventLog = (now: () => number) => {
  let events: LoggedEvent[] = [];
  let head = 0;
  const held: (() => void)[] = [];
  const reads: EventsReadRequest[] = [];
  const watchers: ((request: EventsReadRequest) => void)[] = [];

  const page = (afterSeq: number, limit: number): EndpointReply => {
    const oldest = events[0]?.seq ?? head + 1;
    const gap = afterSeq > head || (afterSeq < head && afterSeq < oldest - 1);
    const from = gap ? oldest - 1 : afterSeq;
    const taken = events.filter((event) => event.seq > from).slice(0, limit);
    return { ok: true, kind: "events.read", head, gap, events: taken };
  };

  const wake = (): void => {
    for (const resume of held.splice(0)) resume();
  };

  return {
    read: async (request: EventsReadRequest): Promise<EndpointReply> => {
      reads.push(request);
      for (const watcher of watchers.splice(0)) watcher(request);
      const { afterSeq } = request;
      if (afterSeq === undefined)
        return { ok: true, kind: "events.read", head, gap: false, events: [] };
      const first = page(afterSeq, request.limit);
      if (first.ok && first.kind === "events.read" && (first.gap || first.events.length > 0)) {
        return first;
      }
      if (request.waitMs <= 0) return first;
      await new Promise<void>((resume) => {
        held.push(resume);
      });
      return page(afterSeq, request.limit);
    },
    publish: (topic: LoggedTopic, payload: unknown): number => {
      head += 1;
      events.push({ seq: head, topic, at: now(), payload });
      wake();
      return head;
    },
    /** Loses the log, as a machine whose state folder was removed does: it counts from 1 again. */
    restart: (): void => {
      events = [];
      head = 0;
    },
    /** Drops every event at or below `seq`, as retention does. */
    forget: (seq: number): void => {
      events = events.filter((event) => event.seq > seq);
    },
    /** Answers every held read with what it finds now. */
    release: wake,
    reads,
    /** Resolves with the next events.read that arrives. */
    nextRead: (): Promise<EventsReadRequest> =>
      new Promise((resolve) => {
        watchers.push(resolve);
      }),
  };
};
