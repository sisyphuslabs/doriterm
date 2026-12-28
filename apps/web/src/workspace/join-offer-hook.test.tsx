import { afterEach, afterAll, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { isJsonObject, type JsonValue } from "@doriface/protocol";
import type { FeedClose } from "@doriface/client";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  FOLLOWED_MS,
  type JoinOffer,
  OFFER_ANSWER_MS,
  REFOLLOW_MAX_MS,
  refollowMs,
  useJoinOffer,
} from "./join-command.ts";

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Object.assign(host, { value: null, version: 0, requests: [] });
});

/** The host's offer document, shared by every connection to it, and the requests written to it. */
const host: { value: JsonValue; version: number; requests: string[] } = { value: null, version: 0, requests: [] };

/**
 * A connection to `host` whose feeds send nothing: `end` ends the newest one as the core would, `failing` subscribes
 * and `failingReads` offer reads fail, and `open()` counts the feeds not yet closed.
 */
type Fake = Parameters<typeof useJoinOffer>[0] & {
  closed: boolean;
  subscribes: number;
  failing: number;
  failingReads: number;
  holdReads: Promise<void> | undefined;
  reads: number;
  end: (reason: FeedClose["reason"]) => void;
  open: () => number;
};
const connectionTo = (): Fake => {
  const feeds: { open: boolean; ends: ((close: { reason: FeedClose["reason"] }) => void)[] }[] = [];
  const connection: Fake = {
    closed: false,
    subscribes: 0,
    failing: 0,
    failingReads: 0,
    holdReads: undefined,
    reads: 0,
    open: () => feeds.filter((each) => each.open).length,
    end: (reason: FeedClose["reason"]) => {
      const newest = feeds.at(-1);
      if (newest === undefined) return;
      newest.open = false;
      for (const listener of newest.ends.splice(0)) listener({ reason });
    },
    subscribe: async () => {
      connection.subscribes += 1;
      if (connection.failing > 0) {
        connection.failing -= 1;
        throw new Error("events.subscribe failed");
      }
      const state: (typeof feeds)[number] = { open: true, ends: [] };
      feeds.push(state);
      return {
        onSnapshot: () => () => {},
        onEvent: () => () => {},
        onClose: (listener: (close: { reason: FeedClose["reason"] }) => void) => (state.ends.push(listener), () => {}),
        close: () => {
          state.open = false;
        },
      };
    },
    call: async (method, ...[params]) => {
      if (method === "doc.get") {
        connection.reads += 1;
        if (connection.holdReads) await connection.holdReads;
        if (connection.failingReads > 0) {
          connection.failingReads -= 1;
          throw new Error("doc.get failed");
        }
        return { value: host.value, version: host.version };
      }
      if (!params || !("value" in params) || !isJsonObject(params.value) || typeof params.value["request"] !== "string")
        throw new Error("expected an offer request");
      host.requests.push(params.value["request"]);
      host.value = params.value;
      host.version += 1;
      return { value: host.value, version: host.version };
    },
  };
  return connection;
};

let shown: JoinOffer = { phase: "asking" };
function Dialog({ connection, client }: { readonly connection: Fake; readonly client?: boolean }) {
  shown = useJoinOffer(connection, true, client);
  return null;
}

test.each([
  ["a computer's invite is shown once its host says that it asks", false, { asks: true }, "ready"],
  ["a computer's invite of a host too old to say so is not shown", false, {}, "failed"],
  ["a browser's invite is shown from an older host too, which always asks about one", true, {}, "ready"],
] as const)("%s", async (_, client, says, phase) => {
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} client={client} />));
  host.value = { request: host.requests[0] ?? "", link: "doriface://pair#a", expiresAt: 5, ...says };
  host.version += 1;
  await act(async () => connection.end("closed_by_core"));
  expect(shown.phase).toBe(phase);
});

test("a join the host accepted on a dropped connection shows as joined on the next one, with no new request (#1780)", async () => {
  const first = connectionTo();
  await act(async () => root.render(<Dialog connection={first} />));
  expect(host.requests).toHaveLength(1);
  const request = host.requests[0] ?? "";

  // The connection drops; meanwhile the host makes the offer and the machine joins with it.
  first.closed = true;
  host.value = { request, joined: { name: "joiner", hostId: "h2" } };
  host.version += 1;
  await act(async () => root.render(<Dialog connection={connectionTo()} />));

  expect(shown).toEqual({ phase: "joined", name: "joiner" });
  expect(host.requests).toEqual([request]);
});

/** The host makes the offer for the dialog's request and the machine joins with it, while no feed is open. */
const joinMeanwhile = (): void => {
  host.value = { request: host.requests[0] ?? "", joined: { name: "joiner", hostId: "h2" } };
  host.version += 1;
};

test("a feed the core ends on a live connection is followed again and the offer read, so a join made meanwhile shows (#1780)", async () => {
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  joinMeanwhile();
  await act(async () => connection.end("closed_by_core"));
  expect(connection.subscribes).toBe(2);
  expect(shown).toEqual({ phase: "joined", name: "joiner" });
});

test("a subscribe that fails is tried again after a backoff, not dropped (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failing = 1;
  joinMeanwhile();
  await act(async () => connection.end("protocol_error"));
  expect(connection.subscribes).toBe(2);
  await act(async () => jest.advanceTimersByTime(249));
  expect(connection.subscribes).toBe(2);
  await act(async () => jest.advanceTimersByTime(1));
  expect(connection.subscribes).toBe(3);
  expect(shown).toEqual({ phase: "joined", name: "joiner" });
});

test("a host that did not answer on the connection before is asked again on the new one, not shown as failed (#1780)", async () => {
  jest.useFakeTimers();
  const first = connectionTo();
  await act(async () => root.render(<Dialog connection={first} />));
  await act(async () => jest.advanceTimersByTime(OFFER_ANSWER_MS));
  expect(shown.phase).toBe("failed");
  first.closed = true;
  await act(async () => root.render(<Dialog connection={connectionTo()} />));
  expect(shown).toEqual({ phase: "asking" });
});

test("a read that fails after following again leaves no feed open behind the new one, nor after the dialog closes (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failingReads = 1;
  await act(async () => connection.end("closed_by_core"));
  // A failed read is not a failed subscribe: nothing follows again, however long the dialog waits.
  await act(async () => jest.advanceTimersByTime(REFOLLOW_MAX_MS));
  expect(connection.subscribes).toBe(2);
  expect(connection.open()).toBe(1);
  await act(async () => root.unmount());
  root = createRoot(container);
  expect(connection.open()).toBe(0);
});

test("following again waits at once, then 250 ms doubling, never past REFOLLOW_MAX_MS (#1780)", () => {
  expect([0, 1, 2, 3, 4, 5, 6, 20].map(refollowMs)).toEqual([
    0,
    250,
    500,
    1000,
    2000,
    4000,
    REFOLLOW_MAX_MS,
    REFOLLOW_MAX_MS,
  ]);
});

test("a feed that was followed FOLLOWED_MS ends and is followed again at once, whatever failed before it (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failing = 1;
  await act(async () => connection.end("protocol_error"));
  await act(async () => jest.advanceTimersByTime(250));
  expect(connection.subscribes).toBe(3);
  await act(async () => jest.advanceTimersByTime(FOLLOWED_MS));
  await act(async () => connection.end("closed_by_core"));
  expect(connection.subscribes).toBe(4);
});

test("a read that fails after following again is read again on the same feed, so a join made meanwhile still shows (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failingReads = 1;
  joinMeanwhile();
  await act(async () => connection.end("closed_by_core"));
  expect(shown).toEqual({ phase: "asking" });
  await act(async () => jest.advanceTimersByTime(250));
  expect(shown).toEqual({ phase: "joined", name: "joiner" });
  expect(connection.subscribes).toBe(2);
});

test("a reread still waiting when the dialog closes never reads again (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failingReads = 100;
  await act(async () => connection.end("closed_by_core"));
  await act(async () => root.unmount());
  root = createRoot(container);
  const before = connection.reads;
  await act(async () => jest.advanceTimersByTime(REFOLLOW_MAX_MS * 4));
  expect(connection.reads).toBe(before);
});

/** Runs the fake clock in short steps, letting each step's promise callbacks run, so chained timers fire as they would. */
const step = (ms: number): Promise<void> =>
  Array.from({ length: Math.ceil(ms / 50) }).reduce<Promise<void>>(
    (previous) =>
      previous.then(() =>
        act(async () => {
          jest.advanceTimersByTime(50);
        }),
      ),
    Promise.resolve(),
  );

test("a second follow while a reread waits replaces it: one reread chain, and none left after the dialog closes (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failingReads = 10_000;
  await act(async () => connection.end("closed_by_core"));
  await step(100);
  await act(async () => connection.end("closed_by_core"));
  await step(30_000);
  await act(async () => root.unmount());
  root = createRoot(container);
  const before = connection.reads;
  await step(30_000);
  expect(connection.reads).toBe(before);
});

test("a connection that closed is not read again while it waits to be replaced (#1780)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));
  connection.failingReads = 10_000;
  await act(async () => connection.end("closed_by_core"));
  await step(30_000);
  connection.closed = true;
  const before = connection.reads;
  await step(30_000);
  // The one reread already waiting when it closed may still go; none follows it.
  expect(connection.reads - before).toBeLessThanOrEqual(1);
});

test("closing after two overlapping offer reads fail cancels both retries (#2323)", async () => {
  jest.useFakeTimers();
  const connection = connectionTo();
  await act(async () => root.render(<Dialog connection={connection} />));

  const pending = Promise.withResolvers<void>();
  connection.holdReads = pending.promise;
  connection.failingReads = 2;
  const before = connection.reads;
  await act(async () => connection.end("closed_by_core"));
  await act(async () => connection.end("closed_by_core"));
  await step(250);
  expect(connection.reads).toBe(before + 2);

  await act(async () => pending.resolve());
  await act(async () => root.render(null));
  await step(500);
  expect(connection.open()).toBe(0);
  expect(connection.reads).toBe(before + 2);
});
