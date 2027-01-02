import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { CoreIds } from "./core-ids.ts";

/** A connection whose list of machines is answered when the test says so. */
function connectionTo(id: string) {
  const asked = Promise.withResolvers<never>();
  let calls = 0;
  const connection = {
    hello: { core: { id } },
    call: () => {
      calls += 1;
      return asked.promise;
    },
  } as unknown as HcConnection;
  return { connection, calls: () => calls, answer: () => asked.resolve({ machines: [] } as never) };
}

test("two that ask at once share one read, and both find the ids", async () => {
  const a = connectionTo("a");
  const told: unknown[] = [];
  const ids = new CoreIds(
    () => true,
    (cores) => void told.push(cores),
  );
  const both = Promise.all([ids.read(a.connection), ids.read(a.connection)]);
  a.answer();
  await both;
  expect([a.calls(), told.length, ids.known]).toEqual([1, 1, told[0] as never]);
  expect(ids.known).toBeDefined();
});

test("the ids of a connection that is no longer the current one are not taken", async () => {
  const a = connectionTo("a");
  let current: unknown = a.connection;
  const ids = new CoreIds(
    (connection) => connection === current,
    () => {
      throw new Error("told of a connection that is gone");
    },
  );
  const read = ids.read(a.connection);
  current = null;
  a.answer();
  await read;
  expect(ids.known).toBeUndefined();
});
