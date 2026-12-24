import { expect, test } from "bun:test";
import { connectionChosen } from "./connection-chosen.ts";
import type { ConnectionState } from "./store.ts";

function connections(phase: ConnectionState["phase"]) {
  const listeners = new Set<() => void>();
  const held = {
    state: { phase },
    listeners,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    become(next: ConnectionState["phase"]) {
      held.state = { phase: next };
      for (const listener of listeners) listener();
    },
  };
  return held;
}

test("a machine chosen before the wait needs no further change, and leaves no listener", async () => {
  const held = connections("open");
  await connectionChosen(held);
  expect(held.listeners.size).toBe(0);
});

test("without a machine the wait ends with the first change that brings one", async () => {
  const held = connections("unconfigured");
  let done = false;
  const waiting = connectionChosen(held).then(() => (done = true));
  held.become("unconfigured");
  await Promise.resolve();
  expect(done).toBe(false);
  held.become("connecting");
  await waiting;
  expect(held.listeners.size).toBe(0);
});
