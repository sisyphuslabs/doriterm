import { afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { InputAnswers } from "./input-answers.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  setSystemTime();
  jest.useRealTimers();
});

const rpcError = (kind: string): HcRpcError => new HcRpcError({ code: -32_000, message: kind, data: { kind } });
const settled = (turns = 6): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => settled(turns - 1));

/** What another machine answers. */
function rig() {
  const questions: PromiseWithResolvers<unknown>[] = [];
  const news: string[] = [];
  const moved: string[] = [];
  const answers = new InputAnswers(
    () => {
      const question = Promise.withResolvers<unknown>();
      questions.push(question);
      return question.promise;
    },
    () => false,
    false,
    {
      movesAgain: (long) => void moved.push(long ? "long" : "short"),
      stoodFor: () => Promise.resolve({ atMostMs: Number.POSITIVE_INFINITY, surely: false }),
    },
    (what) => news.push(what),
  );
  return {
    answers,
    questions,
    news,
    moved,
    key: (nth: number) => answers.wrote(nth, { kind: "key", large: false, last: nth, late: () => undefined }),
    answer: async (nth = questions.length - 1) => {
      questions[nth]?.resolve(null);
      await settled();
    },
    fail: async () => {
      questions.at(-1)?.reject(new Error("lost the line to b during the call"));
      await settled();
    },
  };
}

test("an answer shows that what was written before its question is there, and nothing behind it", async () => {
  const it = rig();
  it.key(3);
  jest.advanceTimersByTime(8);
  it.key(5);
  await it.answer();
  expect([3, 4, 5].map((nth) => it.answers.arrived(nth))).toEqual([true, false, false]);
  jest.advanceTimersByTime(1_000);
  await it.answer();
  expect([it.answers.arrived(5), it.news]).toEqual([true, ["answered", "answered"]]);
});

test("an error that is not about the line is an answer, too: the core got as far as the question", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  it.questions[0]?.reject(rpcError("machine_unknown"));
  await settled();
  jest.advanceTimersByTime(20_000);
  expect([it.answers.arrived(1), it.news]).toEqual([true, ["answered"]]);
});

test("a question that comes back unanswered shows nothing, and says so", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  await it.fail();
  expect([it.answers.arrived(1), it.news]).toEqual([false, ["failed"]]);
});

test("no answer for 10 s is a silence, told each time anew until one comes; an hour asleep is hardly any", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 9_000);
  expect(it.news).toEqual([]);
  jest.advanceTimersByTime(1_000);
  expect([it.news, it.questions.length]).toEqual([["silent"], 2]);
  jest.advanceTimersByTime(5_000);
  setSystemTime(new Date(Date.now() + 3_600_000));
  jest.advanceTimersByTime(2_000);
  expect(it.news).toEqual(["silent"]);
  jest.advanceTimersByTime(3_000);
  expect([it.news, it.questions.length]).toEqual([["silent", "silent"], 3]);
  await it.answer();
  jest.advanceTimersByTime(60_000);
  expect([it.news.slice(0, 3), it.answers.arrived(1)]).toEqual([["silent", "silent", "answered"], true]);
});

test("the browser holds the page back for a minute: the machine is not called silent for it", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 1_000);
  setSystemTime(new Date(Date.now() + 60_000));
  jest.advanceTimersByTime(1_000);
  await it.answer();
  expect(it.news).toEqual(["answered"]);
});

test("a line that answers after it stood still says so, a quick one does not", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 100);
  await it.answer();
  expect(it.moved).toHaveLength(0);
  jest.advanceTimersByTime(2_000);
  it.key(2);
  jest.advanceTimersByTime(8 + 3_000);
  await it.answer();
  expect(it.moved).toEqual(["short"]);
  jest.advanceTimersByTime(2_000);
  it.key(3);
  jest.advanceTimersByTime(8 + 11_000);
  await it.answer();
  expect(it.moved).toEqual(["short", "long"]);
});

test("the browser holds the timers back and goes on drawing: the machine's silence is told all the same", () => {
  const setTimer = globalThis.setTimeout;
  Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  Reflect.set(globalThis, "setTimeout", (run: () => void, ms = 0) => setTimer(run, ms + 3_600_000));
  try {
    it.answers.askNow();
    jest.advanceTimersByTime(11_000);
    expect(it.news).toEqual(["silent"]);
  } finally {
    Reflect.set(globalThis, "setTimeout", setTimer);
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  }
});

test("the timers are held back and the line falls silent 300 ms after an answer: the question goes with a drawn frame, and the silence is told", async () => {
  const setTimer = globalThis.setTimeout;
  Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(20);
  await it.answer();
  Reflect.set(globalThis, "setTimeout", (run: () => void, ms = 0) => setTimer(run, ms + 3_600_000));
  try {
    jest.advanceTimersByTime(300);
    it.key(2);
    jest.advanceTimersByTime(600);
    expect(it.questions).toHaveLength(1);
    jest.advanceTimersByTime(200);
    expect(it.questions).toHaveLength(2);
    jest.advanceTimersByTime(11_000);
    expect(it.news).toEqual(["answered", "silent"]);
  } finally {
    Reflect.set(globalThis, "setTimeout", setTimer);
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  }
});
