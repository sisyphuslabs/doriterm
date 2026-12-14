import { describe, expect, test } from "bun:test";
import type { HcEvent } from "../src/events.ts";
import { ownedEvents } from "../src/owned-events.ts";

const done: IteratorReturnResult<undefined> = { done: true, value: undefined };
const event: HcEvent = { kind: "snapshot", value: {} };

describe("owned event cleanup", () => {
  test.each(["value", "error"] as const)(
    "owner close wins over a queued %s continuation",
    async (kind) => {
      const owner = ownedEvents(() => {
        const iterator: AsyncIterableIterator<HcEvent> = {
          next: async () => {
            if (kind === "error") throw new Error("discarded read");
            return { done: false, value: event };
          },
          return: async () => done,
          [Symbol.asyncIterator]: () => iterator,
        };
        return iterator;
      });
      const pending = owner.events().next();
      await Promise.resolve();
      const closing = owner.close();
      expect(await pending).toEqual(done);
      await closing;
    },
  );

  test("owner close joins an earlier return and reports its cleanup failure", async () => {
    const release = Promise.withResolvers<IteratorResult<HcEvent>>();
    const started = Promise.withResolvers<void>();
    const failure = new Error("cleanup");
    const owner = ownedEvents(() => {
      const iterator: AsyncIterableIterator<HcEvent> = {
        next: async () => ({ done: false, value: event }),
        return: () => {
          started.resolve();
          return release.promise;
        },
        [Symbol.asyncIterator]: () => iterator,
      };
      return iterator;
    });
    const stream = owner.events();
    await stream.next();
    const returning = stream.return?.().catch((error: unknown) => error);
    await started.promise;
    let settled = false;
    const closing = owner
      .close()
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    await new Promise(setImmediate);
    expect(settled).toBe(false);
    release.reject(failure);
    expect(await returning).toBe(failure);
    const result = await closing;
    expect(result instanceof AggregateError ? result.errors : []).toEqual([failure]);
  });

  test("abort releases a generator waiting for input and ends its pending reader", async () => {
    const started = Promise.withResolvers<void>();
    let released = false;
    const owner = ownedEvents((_filter, signal) =>
      (async function* () {
        try {
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
            started.resolve();
          });
          yield event;
        } finally {
          released = true;
        }
      })(),
    );
    const pending = owner.events().next();
    await started.promise;
    await owner.close();
    expect(await pending).toEqual(done);
    expect(released).toBe(true);
  });

  test("a factory failure ends that stream instead of reacquiring on the next read", async () => {
    const failure = new Error("factory");
    let attempts = 0;
    const owner = ownedEvents(() => {
      attempts += 1;
      throw failure;
    });
    const stream = owner.events();
    expect(await stream.next().catch((error: unknown) => error)).toBe(failure);
    expect(await stream.next()).toEqual(done);
    await owner.close();
    expect(attempts).toBe(1);
  });

  test("read and cleanup failures are both retained", async () => {
    const reading = new Error("read");
    const cleanup = new Error("close");
    const owner = ownedEvents(() => {
      const iterator: AsyncIterableIterator<HcEvent> = {
        next: () => Promise.reject(reading),
        return: () => Promise.reject(cleanup),
        [Symbol.asyncIterator]: () => iterator,
      };
      return iterator;
    });
    const error = await owner
      .events()
      .next()
      .catch((cause: unknown) => cause);
    expect(error instanceof SuppressedError ? [error.error, error.suppressed] : []).toEqual([
      cleanup,
      reading,
    ]);
    await owner.close();
  });

  test("an unread stream cannot acquire its producer after owner close", async () => {
    let acquired = false;
    const owner = ownedEvents(() => {
      acquired = true;
      throw new Error("must not acquire");
    });
    const stream = owner.events();
    await owner.close();
    expect(await stream.next()).toEqual(done);
    expect(acquired).toBe(false);
  });

  test("natural exhaustion reports a cleanup failure without duplicating it as a read error", async () => {
    const cleanup = new Error("close");
    const owner = ownedEvents(() => {
      const iterator: AsyncIterableIterator<HcEvent> = {
        next: async () => done,
        return: () => Promise.reject(cleanup),
        [Symbol.asyncIterator]: () => iterator,
      };
      return iterator;
    });
    expect(
      await owner
        .events()
        .next()
        .catch((error: unknown) => error),
    ).toBe(cleanup);
    await owner.close();
  });
});
