import { describe, expect, test } from "bun:test";
import type { EventFilter, EventSource, HcEvent } from "../src/events.ts";
import type { Rpc } from "../src/rpc.ts";
import { connect } from "../sdk.ts";
import { hcEvents } from "../src/events.ts";
import { fakePeer, noConfig, replyLine } from "./support/fake-peer.ts";
import { localCore } from "./support/local-core.ts";

describe("connecting with an injected event source", () => {
  test("fleet shutdown proceeds while direct stream cleanup is still pending", async () => {
    const core = localCore();
    const release = Promise.withResolvers<IteratorResult<HcEvent>>();
    const started = Promise.withResolvers<void>();
    const client = connect({
      rpc: core.rpc,
      events: () => {
        const iterator: AsyncIterableIterator<HcEvent> = {
          next: async () => ({ done: false, value: { kind: "snapshot", value: {} } }),
          return: () => {
            started.resolve();
            return release.promise;
          },
          [Symbol.asyncIterator]: () => iterator,
        };
        return iterator;
      },
    });
    await client.events().next();
    const fleet = client.bunshin.events({ topics: ["device"] })[Symbol.asyncIterator]();
    const pending = fleet.next();
    const closing = client.close();
    await started.promise;
    expect(await pending).toEqual({ done: true, value: undefined });
    release.resolve({ done: true, value: undefined });
    await closing;
  });

  test("disposing a client closes its streams but leaves a remote command running", async () => {
    const core = localCore();
    const peer = fakePeer((socket) =>
      socket.write(replyLine({ jsonrpc: "2.0", id: 1, result: { seq: 1, terminals: [] } })),
    );
    const client = connect({
      rpc: core.rpc,
      events: (filter) => hcEvents(filter, { socket: peer.path }, noConfig),
    });
    const command = await client.run("read value; printf '%s' \"$value\"", { on: "box" });
    const stream = client.events();
    await stream.next();
    const pending = stream.next();
    {
      await using owned = client;
      void owned;
    }
    expect(await pending).toEqual({ done: true, value: undefined });
    await peer.closed;
    await client.close();
    expect(core.runningTerminals()).toBe(1);
    await command.send("still alive");
    await command.wait();
    expect(await command.read()).toContain("still alive");
    await command.remove();
    peer.stop();
  });

  test("dt.events reads from it, and fleet events (settled results) never do", async () => {
    const asked: (EventFilter | undefined)[] = [];
    const snapshot: HcEvent = { kind: "snapshot", value: { seq: 1, terminals: [] } };
    const events: EventSource = (filter) => {
      asked.push(filter);
      return (async function* () {
        yield snapshot;
      })();
    };
    const rpc: Rpc = (method) => Promise.reject(new Error(`no core here: ${method}`));
    const dt = connect({ rpc, events });

    const direct = await dt.events({ terminal: "t1" }).next();
    const jobs = dt.bunshin.events({ topics: ["job"] }).subscribe(() => undefined);
    jobs();

    expect(direct.value).toEqual(snapshot);
    expect(asked).toEqual([{ terminal: "t1" }]);
  });
});
