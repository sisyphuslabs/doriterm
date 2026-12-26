import { beforeEach, describe, expect, test } from "bun:test";
import { TerminalStream } from "@doriface/client";
import { FrameKind } from "@doriface/protocol";
import { terminal } from "../roster/fake-core.test-support.ts";
import { afterLeaving, dropOpeningAttach, leaveUnopened, noteLeaving } from "./leaving-attach.ts";
import { attachAhead, noteViewSize } from "./opening-attach.ts";

// A page that has shown a terminal: with no size known yet nothing is attached ahead (#4695).
beforeEach(() => noteViewSize(100, 30));

/** The attach reply and the core's CLOSE frame arrive separately, under the test's control. */
function pendingAttach(connection: object) {
  const reply = Promise.withResolvers<TerminalStream>();
  const closes: number[] = [];
  const stream = new TerminalStream(
    {
      sendBytes() {},
      send() {},
      sendClose(channel) {
        closes.push(channel);
      },
      unregister() {},
      retireViewer() {},
    },
    { channel: 7, automatic_input: false, resize_notifications: false, terminal: terminal("t1") },
    false,
    true,
  );
  attachAhead(connection, { attach: () => reply.promise }, "t1", {});
  return {
    closes,
    answer: () => reply.resolve(stream),
    acknowledge: () => stream.frame({ channel: stream.channel, kind: FrameKind.Close, payload: new Uint8Array() }),
  };
}

/** Whether `promise` has settled once every queued reaction has run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise<void>((next) => setImmediate(next));
  return done;
}

describe("an attach left by a gone view (#2475)", () => {
  test("a terminal no gone view left an attach on is not held", async () => {
    expect(await settled(afterLeaving({}, "t1"))).toBe(true);
  });

  test("the next view waits until the gone view's attach is answered", async () => {
    const connection = {};
    const gone = Promise.withResolvers<void>();
    noteLeaving(connection, "t1", gone.promise);
    const waiting = afterLeaving(connection, "t1");
    expect(await settled(waiting)).toBe(false);
    gone.resolve();
    expect(await settled(waiting)).toBe(true);
  });

  test("an attach that fails releases the wait too, so the next view never hangs on it", async () => {
    const connection = {};
    const gone = Promise.withResolvers<void>();
    noteLeaving(connection, "t1", gone.promise);
    const waiting = afterLeaving(connection, "t1");
    gone.reject(new Error("refused"));
    expect(await settled(waiting)).toBe(true);
  });

  test("two gone views in a row: the wait holds until both are answered", async () => {
    const connection = {};
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    noteLeaving(connection, "t1", first.promise);
    noteLeaving(connection, "t1", second.promise);
    const waiting = afterLeaving(connection, "t1");
    second.resolve();
    expect(await settled(waiting)).toBe(false);
    first.resolve();
    expect(await settled(waiting)).toBe(true);
  });

  test("other terminals and other connections are not held by it", async () => {
    const connection = {};
    noteLeaving(connection, "t1", Promise.withResolvers<void>().promise);
    expect(await settled(afterLeaving(connection, "t2"))).toBe(true);
    expect(await settled(afterLeaving({}, "t1"))).toBe(true);
  });

  test("once answered, the entry is cleared and a later view is not held", async () => {
    const connection = {};
    const gone = Promise.withResolvers<void>();
    noteLeaving(connection, "t1", gone.promise);
    gone.resolve();
    await settled(afterLeaving(connection, "t1"));
    expect(await settled(afterLeaving(connection, "t1"))).toBe(true);
  });

  test("a gone view's early attach is closed, and the wait lasts until the core has closed it (#2496 review)", async () => {
    const connection = {};
    const pending = pendingAttach(connection);
    const dropped = dropOpeningAttach(connection, "t1");
    noteLeaving(connection, "t1", dropped);
    const waiting = afterLeaving(connection, "t1");
    pending.answer();
    expect(await settled(waiting)).toBe(false);
    expect(pending.closes).toEqual([7]);
    pending.acknowledge();
    expect(await settled(waiting)).toBe(true);
  });

  test("a terminal with no early attach is not held by dropping it", async () => {
    expect(await settled(dropOpeningAttach({}, "t9"))).toBe(true);
  });

  test("a first view gone while it waited settles only after the core closed its early attach (#2500 review)", async () => {
    const connection = {};
    const pending = pendingAttach(connection);
    const left = leaveUnopened(connection, "t1", true);
    pending.answer();
    expect(await settled(left)).toBe(false);
    expect(pending.closes).toEqual([7]);
    pending.acknowledge();
    expect(await settled(left)).toBe(true);
  });

  test("a view that had attached before leaves at once and does not take an early attach", async () => {
    const connection = {};
    pendingAttach(connection);
    expect(await settled(leaveUnopened(connection, "t1", false))).toBe(true);
    expect(await settled(dropOpeningAttach(connection, "t1"))).toBe(false);
  });
});
