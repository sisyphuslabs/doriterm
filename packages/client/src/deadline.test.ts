import { describe, expect, jest, test } from "bun:test";
import { raceDeadline } from "./deadline.ts";

const timeout = () => new Error("timed out");

describe("raceDeadline", () => {
  test("a pre-aborted signal wins and the inner rejection is still observed", async () => {
    const inner = Promise.withResolvers<number>();
    const raced = raceDeadline(inner.promise, { signal: AbortSignal.abort(new Error("gone")) }, timeout);
    inner.reject(new Error("late"));
    await expect(raced).rejects.toThrow("gone");
  });

  test("a non-finite or huge timeout does not fire early", async () => {
    expect(await raceDeadline(Promise.resolve(1), { timeoutMs: Number.POSITIVE_INFINITY }, timeout)).toBe(1);
    const later = new Promise<string>((resolve) => setTimeout(() => resolve("done"), 20));
    expect(await raceDeadline(later, { timeoutMs: 2 ** 40 }, timeout)).toBe("done");
  });
});

test("a timeout that comes due while the page does not run is over at once, unless it asks for more time to read", async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const said: string[] = [];
    const waits = (name: string, wakeGraceMs?: number): void =>
      void raceDeadline(new Promise(() => undefined), { timeoutMs: 1_000, wakeGraceMs }, timeout).catch(
        () => void said.push(name),
      );
    waits("without");
    waits("with", 5_000);
    jest.setSystemTime(600_000);
    jest.advanceTimersByTime(1_000);
    await Promise.resolve();
    await Promise.resolve();
    expect(said).toEqual(["without"]);
    // Late once more: it is over all the same.
    jest.setSystemTime(1_200_000);
    jest.advanceTimersByTime(5_000);
    await Promise.resolve();
    await Promise.resolve();
    expect(said).toEqual(["without", "with"]);
    waits("in time", 5_000);
    jest.advanceTimersByTime(1_000);
    await Promise.resolve();
    await Promise.resolve();
    expect(said).toEqual(["without", "with", "in time"]);
  } finally {
    jest.useRealTimers();
  }
});
