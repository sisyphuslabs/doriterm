import { expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { localCore } from "./support/local-core.ts";

test("a machine that cannot be read is a warning, and dt.bunshin's stream goes on", async () => {
  const core = localCore();
  const failure = new Error("the core stopped");
  const warned = Promise.withResolvers<unknown>();
  process.once("warning", warned.resolve);
  await using dt = connect({
    rpc: (method, params) =>
      method === "machine.list" ? Promise.reject(failure) : core.rpc(method, params),
  });
  const events = dt.bunshin.events({ topics: ["device"] })[Symbol.asyncIterator]();
  let ended = false;
  void events.next().then(({ done }) => (ended = done === true));

  expect(await warned.promise).toBe(failure);
  await new Promise(setImmediate);
  expect(ended).toBe(false);
});
