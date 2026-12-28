import { expect, test } from "bun:test";
import { ValueStore } from "./value-store.ts";

test("listeners hear of a new value, and not of the one already held", () => {
  const store = new ValueStore("a");
  const heard: string[] = [];
  const stop = store.subscribe(() => heard.push(store.value));
  store.set("a");
  store.set("b");
  store.set("b");
  stop();
  store.set("c");
  expect(heard).toEqual(["b"]);
});
