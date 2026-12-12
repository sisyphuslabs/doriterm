import { expect, test } from "bun:test";
import { writersReady } from "./writers-ready.ts";

const done = () => Promise.resolve();

test("the first offer subscription can still be launching after all three publishers finish", async () => {
  const offers = Promise.withResolvers<void>();
  const waiting = writersReady({
    hostInfoSettled: done,
    gitFactsSettled: done,
    meshStatusSettled: done,
    meshOffersReady: () => offers.promise,
  });
  const order: string[] = [];
  const ready = waiting.then(() => order.push("ready"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  order.push("offers");
  offers.resolve();
  await ready;
  expect(order).toEqual(["offers", "ready"]);
});
