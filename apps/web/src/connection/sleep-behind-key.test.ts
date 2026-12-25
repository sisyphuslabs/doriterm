import { HcConnection } from "@doriface/client";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE, STATUS_REPLY, withId } from "../../../../packages/client/src/testing/fixtures.ts";
import { momentNow } from "./moment.ts";
import { wireResume } from "./resume-wiring.ts";
import { sessionInput, watchAnswers } from "./session-input.ts";
import { UnprovenLinks } from "./wake.ts";

afterEach(() => mock.restore());

const S = 1_000;
const ticks = (turns = 30): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => ticks(turns - 1));

/** The page's timers on a clock that goes on while the computer sleeps, as a browser's does on Windows. */
function sleepyClock() {
  let now = 1_000_000;
  let last = 0;
  const timers = new Map<number, { readonly due: number; readonly run: () => void }>();
  spyOn(Date, "now").mockImplementation(() => now);
  spyOn(performance, "now").mockImplementation(() => now);
  spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms = 0) => {
    last += 1;
    timers.set(last, { due: now + ms, run });
    return last;
  }) as unknown as typeof setTimeout);
  spyOn(globalThis, "clearTimeout").mockImplementation(((id: number) => void timers.delete(id)) as typeof clearTimeout);
  const due = () =>
    [...timers].filter(([, timer]) => timer.due <= now).toSorted(([, one], [, other]) => one.due - other.due);
  const fire = async ([next, ...rest]: ReturnType<typeof due>): Promise<void> => {
    if (next === undefined) return;
    if (timers.delete(next[0])) next[1].run();
    await ticks();
    return fire(rest);
  };
  const runs = async (ms: number): Promise<void> => {
    const step = Math.min(ms, 100);
    now += step;
    await fire(due());
    if (ms > step) return runs(ms - step);
  };
  /** At waking every overdue timer runs once, before anything that came over the network. */
  const sleeps = async (ms: number): Promise<void> => {
    now += ms;
    await fire(due());
  };
  return { runs, sleeps };
}

/** A key typed on `machine` (undefined: the computer the page is connected to), over a real client. */
async function typedOn(machine: string | undefined) {
  const clock = sleepyClock();
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  let sent = 0;
  const secure = {
    detached: false,
    closed: false,
    get counters() {
      return { sent };
    },
    allowResume: () => undefined,
    onDetached: () => () => undefined,
  };
  const session = { secure, redial: () => Promise.reject(new Error("no other line")) };
  const wiring = wireResume({ connection, path: "relay", session } as unknown as Parameters<typeof wireResume>[0], {
    resuming: () => undefined,
    links: new UnprovenLinks(),
  });
  const input = sessionInput.get(connection);
  const said: string[] = [];
  watchAnswers((from, _, news) => void (from === input && said.push(news)));
  input?.write(
    () => (sent += 1) > 0,
    { kind: "key", at: momentNow(), lineBegun: false, ...(machine === undefined ? {} : { machine }) },
    { notSent: () => undefined, late: () => void said.push("late") },
  );
  await clock.runs(100);
  const { id } = await core.waitRequest(machine === undefined ? "server.status" : "doc.get");
  const comes = async (reply: string): Promise<void> => {
    core.pushFrame(0, 0, withId(reply, Number(id)));
    await ticks();
  };
  return {
    ...clock,
    connection,
    said,
    answer: () => comes(STATUS_REPLY),
    fails: () =>
      comes(
        '{"id":1,"jsonrpc":"2.0","error":{"code":-32000,"message":"the line broke","data":{"kind":"unavailable"}}}',
      ),
    end: () => {
      wiring?.stop();
      connection.close();
    },
  };
}

test("the answer behind a key came before the sleep and is read after the overdue timer: the key is there, not a word", async () => {
  const it = await typedOn("b");
  await it.sleeps(600 * S);
  expect(it.said).toEqual([]);
  await it.answer();
  await it.runs(20 * S);
  expect([it.said, sessionInput.get(it.connection)?.arrived(1, "b")]).toEqual([["answered"], true]);
  it.end();
});

test("the line broke in the sleep and that is read after the overdue timer: the key is in doubt", async () => {
  const it = await typedOn("b");
  await it.sleeps(600 * S);
  await it.fails();
  expect(it.said).toEqual(["failed"]);
  it.end();
});

test("nothing comes after the sleep: the key is in doubt 5 s after waking", async () => {
  const it = await typedOn("b");
  await it.sleeps(600 * S);
  await it.runs(4_900);
  expect(it.said).toEqual([]);
  await it.runs(100);
  expect(it.said).toEqual(["failed"]);
  it.end();
});

test("a key that stood on a silent line for 12 s and then slept: it did arrive late, and that is told", async () => {
  const own = await typedOn(undefined);
  await own.runs(12 * S);
  await own.sleeps(600 * S);
  await own.answer();
  expect(own.said).toContain("late");
  own.end();
  mock.restore();
  const other = await typedOn("b");
  await other.runs(12 * S);
  await other.sleeps(600 * S);
  expect(other.said).toEqual(["silent"]);
  other.end();
});

test("any other call is over at once, at waking as well as while the page runs", async () => {
  const it = await typedOn("b");
  const over: string[] = [];
  void it.connection.call("terminal.list", {}, { timeoutMs: 5 * S }).catch(() => void over.push("late"));
  await it.sleeps(600 * S);
  expect(over).toEqual(["late"]);
  void it.connection.call("terminal.list", {}, { timeoutMs: 5 * S }).catch(() => void over.push("in time"));
  await it.runs(5 * S);
  expect(over).toEqual(["late", "in time"]);
  it.end();
});
