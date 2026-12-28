import { type ByteLink, HcConnection } from "@doriface/client";
import type { SecureSession } from "@doriface/crypto";
import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from "bun:test";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE, STATUS_REPLY, withId } from "../../../../packages/client/src/testing/fixtures.ts";
import { hostClocks } from "./host-clock.ts";
import { momentNow } from "./moment.ts";
import { wireResume } from "./resume-wiring.ts";
import { sessionInput } from "./session-input.ts";
import { UnprovenLinks } from "./wake.ts";

let now = 1_000;
beforeEach(() => void spyOn(performance, "now").mockImplementation(() => now));
afterEach(() => mock.restore());

type ResumeOptions = NonNullable<Parameters<SecureSession["allowResume"]>[0]>;

const ticks = (turns = 30): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => ticks(turns - 1));

/** A session whose socket the test drops; the next socket carries it on. */
function droppable(dialled: Promise<unknown> = Promise.resolve()) {
  let detached = false;
  let sent = 0;
  let endsAt: ResumeOptions["endsAt"];
  let onDetached: ((reason: Error) => void) | undefined;
  const socket: ByteLink = { send() {}, onData: () => () => {}, onClose: () => () => {}, close() {} };
  const secure = {
    get detached() {
      return detached;
    },
    closed: false,
    get counters() {
      return { sent };
    },
    allowResume: (options: ResumeOptions) => void (endsAt = options.endsAt),
    onDetached: (listener: (reason: Error) => void) => {
      onDetached = listener;
      return () => undefined;
    },
    // The host says that it has everything.
    resume: async () => {
      endsAt?.(sent);
      detached = false;
    },
  } as unknown as SecureSession;
  return {
    session: { secure, redial: async () => (await dialled, socket) },
    record: () => (sent += 1) > 0,
    drop: () => {
      detached = true;
      onDetached?.(new Error("socket dropped"));
    },
  };
}

test("a call that was out during an outage does not count as a round trip", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const { session, drop } = droppable();
  const back = Promise.withResolvers<void>();
  const wiring = wireResume(
    { connection, path: "relay", session },
    { resuming: (on) => void (on || back.resolve()), links: new UnprovenLinks() },
  );
  const status = connection.call("server.status");
  const asked = await core.waitRequest("server.status");
  drop();
  now += 8_000;
  await back.promise;
  now += 20;
  core.pushFrame(0, 0, withId(STATUS_REPLY, Number(asked.id)));
  await status;

  expect(connection.rtt).toBeUndefined();
  wiring?.stop();
  connection.close();
});

test("after a break what waited goes out behind an answer of the core, which says first what programs have ended", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const { session, drop } = droppable();
  const links = new UnprovenLinks();
  const settled: boolean[] = [];
  let next = Promise.withResolvers<void>();
  links.subscribe((_, proven) => {
    settled.push(proven);
    next.resolve();
  });
  let back = Promise.withResolvers<void>();
  const wiring = wireResume(
    { connection, path: "relay", session },
    { resuming: (on) => void (on || back.resolve()), links },
  );
  const answer = (nth: number): void => core.pushFrame(0, 0, withId(STATUS_REPLY, Number(core.requests()[nth]?.id)));

  drop();
  await back.promise;
  await core.waitFrame(() => core.requests().length === 1);
  expect([settled, links.has(connection)]).toEqual([[], true]);
  // Dropped again before the answer: that answer says nothing about the second break.
  back = Promise.withResolvers<void>();
  drop();
  await back.promise;
  await core.waitFrame(() => core.requests().length === 2);
  answer(0);
  answer(1);
  await next.promise;
  expect([settled, links.has(connection)]).toEqual([[true], false]);

  // The connection ends before the answer: what waits is for the next one.
  next = Promise.withResolvers<void>();
  back = Promise.withResolvers<void>();
  drop();
  await back.promise;
  await core.waitFrame(() => core.requests().length === 3);
  connection.close();
  await next.promise;
  expect(settled).toEqual([true, false]);
  wiring?.stop();
});

test("the line falls silent right after a resume, with a question from before it still out: a key typed then is told as late", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const { session, drop, record } = droppable();
  const back = Promise.withResolvers<void>();
  const wiring = wireResume(
    { connection, path: "relay", session },
    { resuming: (on) => void (on || back.resolve()), links: new UnprovenLinks() },
  );
  mock.restore();
  jest.useFakeTimers();
  try {
    const told: string[] = [];
    const key = (name: string): void =>
      void sessionInput
        .get(connection)
        ?.write(
          record,
          { kind: "key", at: momentNow(), lineBegun: false },
          { late: () => void told.push(name), notSent: () => void told.push(`${name} not sent`) },
        );
    key("before");
    jest.advanceTimersByTime(3_000);
    drop();
    jest.advanceTimersByTime(3_000);
    await back.promise;
    key("behind");
    jest.advanceTimersByTime(12_000);
    let given = 0;
    const answerRest = async (): Promise<void> => {
      await ticks();
      for (const { id } of core.requests().slice(given)) core.pushFrame(0, 0, withId(STATUS_REPLY, Number(id)));
      given = core.requests().length;
      await ticks();
    };
    await answerRest();
    jest.advanceTimersByTime(1_100);
    await answerRest();
    expect(told).toEqual(["behind"]);
  } finally {
    jest.useRealTimers();
    wiring?.stop();
    connection.close();
  }
});

test("the line is gone for 30 s behind a key the host has: it came before that, so it is not late; and the host's clock is read again", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const dialled = Promise.withResolvers<void>();
  const { session, drop, record } = droppable(dialled.promise);
  const back = Promise.withResolvers<void>();
  const wiring = wireResume(
    { connection, path: "relay", session },
    { resuming: (on) => void (on || back.resolve()), links: new UnprovenLinks() },
  );
  const clocks = (): number => core.requests().filter(({ method }) => method === "doc.get").length;
  mock.restore();
  jest.useFakeTimers();
  try {
    hostClocks.of(connection, undefined).ask();
    await ticks();
    const [clock] = core.requests();
    const value = { v: 1, core: "00d1f2a3b4c5d6e7", now: 5_000 };
    const result = { name: "doriface-clock", value, version: 1 };
    core.pushFrame(0, 0, JSON.stringify({ jsonrpc: "2.0", id: Number(clock?.id), result }));
    await ticks();
    expect([clocks(), hostClocks.of(connection, undefined).time?.core]).toEqual([1, value.core]);

    const told: string[] = [];
    sessionInput
      .get(connection)
      ?.write(
        record,
        { kind: "key", at: momentNow(), lineBegun: false },
        { late: () => void told.push("late"), notSent: () => void told.push("not sent") },
      );
    jest.advanceTimersByTime(3_000);
    drop();
    jest.advanceTimersByTime(30_000);
    dialled.resolve();
    await back.promise;
    await ticks();
    expect([told, clocks()]).toEqual([[], 2]);
  } finally {
    jest.useRealTimers();
    wiring?.stop();
    connection.close();
  }
});
