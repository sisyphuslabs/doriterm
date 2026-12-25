import { type ByteLink, HcConnection } from "@doriface/client";
import type { SecureSession } from "@doriface/crypto";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE, STATUS_REPLY, withId } from "../../../../packages/client/src/testing/fixtures.ts";
import { wireResume } from "./resume-wiring.ts";
import { UnprovenLinks } from "./wake.ts";

let now = 1_000;
beforeEach(() => void spyOn(performance, "now").mockImplementation(() => now));
afterEach(() => mock.restore());

/** A session whose socket the test drops; the next socket carries it on. */
function droppable() {
  let detached = false;
  let onDetached: ((reason: Error) => void) | undefined;
  const socket: ByteLink = { send() {}, onData: () => () => {}, onClose: () => () => {}, close() {} };
  const secure = {
    get detached() {
      return detached;
    },
    closed: false,
    allowResume: () => undefined,
    onDetached: (listener: (reason: Error) => void) => {
      onDetached = listener;
      return () => undefined;
    },
    resume: async () => void (detached = false),
  } as unknown as SecureSession;
  return {
    session: { secure, redial: async () => socket },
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
