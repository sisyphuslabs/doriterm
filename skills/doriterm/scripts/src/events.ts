import { DoritermError, hasCode, REPORT_HC } from "./errors.ts";
import { hcSocketPath, processWhere, type HcOptions, type HcWhere } from "./hc-socket.ts";
import { isRaw, rawOf, type Raw } from "./json.ts";
import { openLines, reasonOf, wireLine, type Line } from "./lines.ts";
import { hcAddress, hcUnreachable, replyError } from "./rpc.ts";
import type { Labels } from "./terminals.ts";

export type EventFilter = {
  readonly terminal?: string;
  readonly childrenOf?: string;
  readonly labels?: Labels;
};

/**
 * What the stream yields. `snapshot` is the subscription's answer and always comes first.
 * `missed` means the subscriber fell behind; a fresh snapshot follows it. A notification
 * method this SDK does not know arrives as `notification` under its own method name.
 */
export type HcEvent =
  | { readonly kind: "snapshot"; readonly value: Raw }
  | { readonly kind: "event"; readonly value: Raw }
  | { readonly kind: "missed"; readonly value: Raw }
  | { readonly kind: "notification"; readonly method: string; readonly value: Raw };

/**
 * A stream of the core's events. The first value is the snapshot. `return()` closes the socket
 * at once, even while a `next()` waits. A stream the core ends rejects `next()` with
 * `hc_stream_lost`; a subscription the core refuses rejects with the core's kind.
 */
// Injected producers must release their resources and unblock next() when signal aborts.
export type EventSource = (
  filter: EventFilter | undefined,
  signal: AbortSignal,
) => AsyncIterableIterator<HcEvent>;
export type DisposableEventStream = AsyncIterableIterator<HcEvent> & AsyncDisposable;

const notification = (message: Raw): HcEvent | undefined => {
  const method = message["method"];
  const value = rawOf(message["params"]);
  if (typeof method !== "string" || method === "heartbeat") return undefined;
  if (method === "event") return { kind: "event", value };
  if (method === "missed") return { kind: "missed", value };
  return { kind: "notification", method, value };
};

const subscribeParams = (filter: EventFilter): Raw => ({
  ...(filter.terminal === undefined ? {} : { terminal: hcAddress(filter.terminal) }),
  ...(filter.childrenOf === undefined ? {} : { children_of: hcAddress(filter.childrenOf) }),
  ...(filter.labels === undefined ? {} : { labels: filter.labels }),
});

const DONE: IteratorReturnResult<undefined> = { done: true, value: undefined };

/** Starts a timer and returns what cancels it. Tests pass fake timers here. */
export type Timers = { readonly start: (fire: () => void, ms: number) => () => void };

const realTimers: Timers = {
  start: (fire, ms) => {
    const timer = setTimeout(fire, ms);
    return () => clearTimeout(timer);
  },
};

export type StreamTuning = {
  readonly signal?: AbortSignal;
  readonly queueCap?: number;
  readonly snapshotMs?: number;
  readonly silenceMs?: number;
  readonly timers?: Timers;
};

const QUEUE_CAP = 4096;
const SNAPSHOT_MS = 60_000;
// hc sends a heartbeat every 15 s; three missed in a row mean the stream is gone.
const SILENCE_MS = 3 * 15_000;
const FELL_BEHIND: HcEvent = { kind: "missed", value: { reason: "the consumer fell behind" } };
const LOST_HINT = "subscribe again: the first value is a fresh snapshot";

export const hcEvents = (
  filter: EventFilter = {},
  options: HcOptions = {},
  where: HcWhere = processWhere(),
  tuning: StreamTuning = {},
): DisposableEventStream => {
  const subscribe = wireLine({
    jsonrpc: "2.0",
    id: 1,
    method: "events.subscribe",
    params: subscribeParams(filter),
  });
  const timers = tuning.timers ?? realTimers;
  const cap = tuning.queueCap ?? QUEUE_CAP;
  let queue: HcEvent[] = [];
  const waiting: PromiseWithResolvers<IteratorResult<HcEvent, undefined>>[] = [];
  let failure: Error | undefined;
  let stopped = false;
  let started = false;
  let behind = false;
  let line: Line | undefined;
  let generation = 0;
  let subscribed = false;
  let disarm = (): void => undefined;

  const arm = (ms: number, silent: string): void => {
    disarm();
    disarm = timers.start(
      () => fail(new DoritermError("hc_stream_lost", `${silent} in ${ms} ms`, LOST_HINT)),
      ms,
    );
  };
  const hangUp = (): void => {
    disarm();
    disarm = () => undefined;
    generation += 1;
    line?.close();
    line = undefined;
  };
  const settle = (): void => {
    for (let waiter = waiting.shift(); waiter !== undefined; waiter = waiting.shift()) {
      const next = queue.shift();
      if (next !== undefined) waiter.resolve({ done: false, value: next });
      else if (failure !== undefined) {
        waiter.reject(failure);
        failure = undefined;
        stopped = true;
        tuning.signal?.removeEventListener("abort", close);
      } else if (stopped) waiter.resolve(DONE);
      else {
        waiting.unshift(waiter);
        return;
      }
    }
  };
  const fail = (error: Error): void => {
    if (stopped || failure !== undefined) return;
    failure = error;
    hangUp();
    settle();
  };
  const fellBehind = (): void => {
    hangUp();
    queue = [FELL_BEHIND];
    behind = true;
  };
  const onMessage = (own: number) => (message: Raw) => {
    if (own !== generation || failure !== undefined) return;
    if (message["id"] === 1) {
      const result = message["result"];
      if (subscribed) {
        return fail(
          new DoritermError("bad_reply", "hc answered events.subscribe twice", REPORT_HC),
        );
      }
      if (isRaw(message["error"])) return fail(replyError("events.subscribe", message["error"]));
      if (!isRaw(result)) {
        return fail(
          new DoritermError(
            "bad_reply",
            "hc events.subscribe answered with no snapshot",
            REPORT_HC,
          ),
        );
      }
      subscribed = true;
      queue.push({ kind: "snapshot", value: result });
    } else {
      const event = notification(message);
      // The snapshot comes first: before it, only a heartbeat is expected.
      if (!subscribed && event !== undefined) {
        return fail(
          new DoritermError("bad_reply", `hc sent ${event.kind} before the snapshot`, REPORT_HC),
        );
      }
      if (event !== undefined) queue.push(event);
    }
    // Until the snapshot is in, its own budget stays armed: heartbeats alone do not extend it.
    if (subscribed)
      arm(tuning.silenceMs ?? SILENCE_MS, "the core sent nothing, not even a heartbeat,");
    settle();
    if (queue.length > cap) fellBehind();
  };
  const onEnd = (own: number) => (error?: Error) => {
    if (own !== generation) return;
    const why = error === undefined ? "" : `: ${reasonOf(error)}`;
    fail(new DoritermError("hc_stream_lost", `the core ended the event stream${why}`, LOST_HINT));
  };
  const connect = (): void => {
    generation += 1;
    subscribed = false;
    const own = generation;
    void Promise.resolve()
      .then(() => openLines(hcSocketPath(options, where), onMessage(own), onEnd(own)))
      .then(
        (opened) => {
          if (own !== generation || stopped || failure !== undefined) return opened.close();
          line = opened;
          arm(tuning.snapshotMs ?? SNAPSHOT_MS, "the core sent no snapshot");
          opened.send(subscribe);
        },
        (error: unknown) => {
          if (own !== generation) return;
          if (hasCode(error, "socket_unreachable")) fail(hcUnreachable(error));
          else
            fail(
              error instanceof Error
                ? error
                : new DoritermError("hc_stream_lost", String(error), LOST_HINT),
            );
        },
      );
  };

  const close = (): void => {
    tuning.signal?.removeEventListener("abort", close);
    stopped = true;
    failure = undefined;
    queue = [];
    hangUp();
    settle();
  };
  const iterator: DisposableEventStream = {
    next: () => {
      if (stopped) return Promise.resolve(DONE);
      const waiter = Promise.withResolvers<IteratorResult<HcEvent, undefined>>();
      waiting.push(waiter);
      settle();
      if (!started || (behind && waiting.length > 0)) {
        started = true;
        behind = false;
        connect();
      }
      return waiter.promise;
    },
    return: () => {
      close();
      return Promise.resolve(DONE);
    },
    [Symbol.asyncDispose]: () => {
      close();
      return Promise.resolve();
    },
    [Symbol.asyncIterator]: () => iterator,
  };
  if (tuning.signal?.aborted === true) close();
  else tuning.signal?.addEventListener("abort", close, { once: true });
  return iterator;
};
