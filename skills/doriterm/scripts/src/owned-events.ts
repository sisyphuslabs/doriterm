import { checkOptions } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import type { DisposableEventStream, EventSource, HcEvent } from "./events.ts";

/** A client's subscriptions, never its remote terminals or executor. */
export const ownedEvents = (source: EventSource) => {
  const streams = new Set<() => Promise<void>>();
  let closing: Promise<void> | undefined;
  const done: IteratorReturnResult<undefined> = { done: true, value: undefined };

  const events = (filter?: Parameters<EventSource>[0]): DisposableEventStream => {
    checkOptions(fail, "events", filter, ["terminal", "childrenOf", "labels"]);
    let iterator: AsyncIterableIterator<HcEvent> | undefined;
    let stopped = closing !== undefined;
    let cleanup: Promise<void> | undefined;
    const controller = new AbortController();
    const readers = new Set<PromiseWithResolvers<IteratorResult<HcEvent>>>();
    const close = (): Promise<void> => {
      if (cleanup !== undefined) return cleanup;
      stopped = true;
      for (const reader of readers) reader.resolve(done);
      readers.clear();
      cleanup = Promise.resolve()
        .then(async () => {
          controller.abort();
          await iterator?.return?.();
        })
        .finally(() => {
          streams.delete(close);
          iterator = undefined;
        });
      return cleanup;
    };
    const stream: DisposableEventStream = {
      next: async () => {
        if (stopped || closing !== undefined) return done;
        let result: IteratorResult<HcEvent>;
        const reader = Promise.withResolvers<IteratorResult<HcEvent>>();
        readers.add(reader);
        try {
          if (iterator === undefined) {
            streams.add(close);
            iterator = source(filter, controller.signal);
          }
          void iterator.next().then(reader.resolve, reader.reject);
          result = await reader.promise;
        } catch (error) {
          if (stopped || closing !== undefined) return done;
          try {
            await close();
          } catch (cleanupError) {
            throw new SuppressedError(cleanupError, error, "Event read and cleanup failed");
          }
          throw error;
        } finally {
          readers.delete(reader);
        }
        if (stopped || closing !== undefined) return done;
        if (result.done) await close();
        return result;
      },
      return: async () => {
        await close();
        return done;
      },
      [Symbol.asyncDispose]: close,
      [Symbol.asyncIterator]: () => stream,
    };
    return stream;
  };

  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    const active = [...streams];
    closing = Promise.resolve().then(async () => {
      const results = await Promise.allSettled(active.map((stop) => stop()));
      const errors = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (errors.length > 0) throw new AggregateError(errors, "Failed to close event streams");
    });
    return closing;
  };
  return { events, close };
};
