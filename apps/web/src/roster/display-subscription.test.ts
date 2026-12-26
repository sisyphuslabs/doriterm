import { expect, test } from "bun:test";
import { displaySubscription } from "./display-subscription.ts";

test("a burst has one deadline, reads the latest value and cannot notify after the last reader leaves", () => {
  const source = new Set<() => void>();
  const pending = new Set<() => void>();
  let scheduled = 0;
  const subscribe = displaySubscription(
    (change) => {
      source.add(change);
      return () => source.delete(change);
    },
    (flush) => {
      scheduled += 1;
      pending.add(flush);
      return () => pending.delete(flush);
    },
  );
  let value = 0;
  const publish = (): void => {
    value += 1;
    for (const notify of source) notify();
  };
  const seen: number[] = [];
  const first = subscribe(() => seen.push(-1));
  const last = subscribe(() => seen.push(value));
  for (let i = 0; i < 27; i++) publish();
  expect(scheduled).toBe(1);
  first();
  for (const flush of pending) {
    pending.delete(flush);
    flush();
  }
  expect(seen).toEqual([27]);
  publish();
  expect(scheduled).toBe(2);
  last();
  expect(pending.size).toBe(0);
  expect(source.size).toBe(0);
});

function unsubscribed(): never {
  throw new Error("the display has no subscriber");
}

test("an immediate publication consumes the pending burst and leaves the next burst batched", () => {
  let defer: () => void = unsubscribed;
  let publishNow: () => void = unsubscribed;
  const pending = new Set<() => void>();
  const subscribe = displaySubscription(
    (later, now) => {
      defer = later;
      publishNow = now;
      return () => undefined;
    },
    (run) => {
      pending.add(run);
      return () => pending.delete(run);
    },
  );
  let reads = 0;
  const leave = subscribe(() => reads++);
  defer();
  defer();
  expect(pending.size).toBe(1);
  publishNow();
  expect(reads).toBe(1);
  expect(pending.size).toBe(0);
  defer();
  defer();
  expect(reads).toBe(1);
  expect(pending.size).toBe(1);
  leave();
  expect(pending.size).toBe(0);
});
