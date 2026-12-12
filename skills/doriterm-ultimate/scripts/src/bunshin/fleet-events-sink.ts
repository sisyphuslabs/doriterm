import type { FleetEventTopic } from "./fleet-events-options.ts";

/** bunshin's per-iterator queue bound (machine-sdk fleet-events.ts:1). */
export const CLIENT_EVENT_QUEUE_LIMIT = 1_000;

export type FleetEvent = {
  readonly topic: FleetEventTopic;
  readonly seq: number;
  readonly at: number;
  readonly machineId?: string;
  readonly payload: unknown;
  readonly gap?: true;
};

/** An event before the stream numbers it. */
export type FleetEventDraft = Omit<FleetEvent, "seq">;

export type FleetEventSource = AsyncDisposable & {
  subscribe(listener: (event: FleetEvent) => void): () => void;
  [Symbol.asyncIterator](): AsyncIterator<FleetEvent> & AsyncDisposable;
};

const marked = (event: FleetEvent): FleetEvent =>
  event.gap === true ? event : { ...event, gap: true };

// bunshin's BoundedEventBuffer (fleet-events.ts:104-146): a full queue drops its oldest event, and
// the next event handed out carries gap.
const boundedBuffer = (limit: number) => {
  const queue: FleetEvent[] = [];
  const waiters: ((event: FleetEvent | undefined) => void)[] = [];
  let gap = false;
  let closed = false;
  const withGap = (event: FleetEvent): FleetEvent => {
    if (!gap) return event;
    gap = false;
    return marked(event);
  };
  return {
    push: (event: FleetEvent): void => {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter !== undefined) return waiter(withGap(event));
      if (queue.length >= limit) {
        queue.shift();
        gap = true;
      }
      queue.push(event);
    },
    pull: (): Promise<FleetEvent | undefined> => {
      const next = queue.shift();
      if (next !== undefined) return Promise.resolve(withGap(next));
      if (closed) return Promise.resolve(undefined);
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    },
    close: (): void => {
      if (closed) return;
      closed = true;
      queue.length = 0;
      for (const waiter of waiters.splice(0)) waiter(undefined);
    },
  };
};

type EventBuffer = ReturnType<typeof boundedBuffer>;

export type SinkOptions = {
  readonly limit: number;
  readonly onActive: () => void;
  readonly onIdle: () => void;
  /** Where a listener's throw goes, so one listener cannot stop the stream for the rest. */
  readonly report: (error: unknown) => void;
};

/** bunshin's EventSink (fleet-events.ts:154-229), numbering events as the hub does per subscription. */
export const eventSink = (options: SinkOptions) => {
  const listeners = new Set<(event: FleetEvent) => void>();
  const buffers = new Set<EventBuffer>();
  let closed = false;
  let seq = 0;
  const consumers = (): number => listeners.size + buffers.size;
  const idle = (): void => {
    if (consumers() === 0) options.onIdle();
  };
  const close = (): void => {
    if (closed) return;
    closed = true;
    listeners.clear();
    for (const buffer of buffers) buffer.close();
    buffers.clear();
    options.onIdle();
  };

  const source: FleetEventSource = {
    [Symbol.asyncDispose]: async () => {
      close();
    },
    subscribe: (listener) => {
      if (closed) return () => undefined;
      const first = consumers() === 0;
      listeners.add(listener);
      if (first) options.onActive();
      return () => {
        if (listeners.delete(listener)) idle();
      };
    },
    [Symbol.asyncIterator]: () => {
      const first = consumers() === 0;
      const buffer = boundedBuffer(options.limit);
      let stopped = false;
      if (closed) buffer.close();
      else buffers.add(buffer);
      if (first && !closed) options.onActive();
      const stop = (): void => {
        stopped = true;
        buffer.close();
        if (buffers.delete(buffer)) idle();
      };
      return {
        next: async () => {
          const value = await buffer.pull();
          if (closed || stopped) return { done: true, value: undefined };
          if (value !== undefined) return { done: false, value };
          if (buffers.delete(buffer)) idle();
          return { done: true, value: undefined };
        },
        return: async () => {
          stop();
          return { done: true, value: undefined };
        },
        [Symbol.asyncDispose]: async () => {
          stop();
        },
      };
    },
  };

  return {
    source,
    push: (draft: FleetEventDraft): void => {
      if (closed) return;
      seq += 1;
      const event: FleetEvent = { ...draft, seq };
      for (const listener of listeners) {
        try {
          listener(event);
        } catch (error) {
          options.report(error);
        }
      }
      for (const buffer of buffers) buffer.push(event);
    },
    close,
  };
};
