import { afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { HcRpcError } from "@doriface/protocol";
import { HostClock, HostClocks } from "./host-clock.ts";
import { momentNow } from "./moment.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  setSystemTime();
  jest.useRealTimers();
});

const CORE = "00d1f2a3b4c5d6e7";
/** The computer sleeps: the wall clock goes on, the page's running clock and its timers do not. */
const sleep = (ms: number): void => void setSystemTime(new Date(Date.now() + ms));
const rpcError = (kind: string): HcRpcError => new HcRpcError({ code: -32_000, message: kind, data: { kind } });
const settled = (turns = 4): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => settled(turns - 1));

function rig() {
  const questions: PromiseWithResolvers<unknown>[] = [];
  const events: string[] = [];
  const clock = new HostClock(
    () => {
      const question = Promise.withResolvers<unknown>();
      questions.push(question);
      return question.promise;
    },
    () => void events.push("answered"),
  );
  const answer = async (value: unknown, at = questions.length - 1): Promise<void> => {
    questions[at]?.resolve(value);
    await settled();
  };
  return { clock, questions, events, answer };
}
const at = (now: number) => ({ v: 1, core: CORE, now });

test("a key's time in the host's clock is never too young: the answer's way counts as age", async () => {
  const { clock, answer, events } = rig();
  expect(clock.time).toBeUndefined();
  clock.ask();
  clock.ask();
  jest.advanceTimersByTime(400);
  await answer(at(50_000));
  jest.advanceTimersByTime(1_000);
  const key = momentNow();
  jest.advanceTimersByTime(2_000);
  expect([clock.time?.core, clock.time?.of(key), events]).toEqual([CORE, 51_000, ["answered"]]);
});

/** One question, answered after `way` with the host's time `now`. */
async function answered({ clock, answer }: ReturnType<typeof rig>, way: number, now: number): Promise<void> {
  clock.ask();
  jest.advanceTimersByTime(way);
  await answer(at(now));
}

test("the answer that can be wrong by the least counts: a slow one never takes the place of a quick one", async () => {
  const it = rig();
  await answered(it, 900, 1_000);
  await answered(it, 100, 1_900);
  expect(it.clock.time?.of(momentNow())).toBe(1_900);
  jest.advanceTimersByTime(60_000);
  // This one took a stall of 8 s: by it, a key would look 8 s too old.
  await answered(it, 8_000, 61_900);
  // Less what the two clocks may have drifted apart in 69 s.
  expect(69_900 - (it.clock.time?.of(momentNow()) ?? 0)).toBeCloseTo(6.8, 1);
  // After an hour the two clocks may have drifted apart, and a quick answer is better again.
  jest.advanceTimersByTime(3_600_000);
  await answered(it, 150, 4_000_000);
  expect(it.clock.time?.of(momentNow())).toBe(4_000_000);
  jest.advanceTimersByTime(6 * 3_600_000 + 1);
  expect(it.clock.time).toBeUndefined();
});

test("two keys typed in one go keep their distance, whatever the clock says between them", async () => {
  const it = rig();
  await answered(it, 900, 1_000);
  const first = it.clock.time?.of(momentNow()) ?? 0;
  await answered(it, 100, 2_000);
  expect((it.clock.time?.of(momentNow()) ?? 0) - first).toBe(100);
  jest.advanceTimersByTime(1_001);
  expect(it.clock.time?.of(momentNow())).toBe(3_001);
});

test("while the person types, the clock is read again once a minute", async () => {
  const it = rig();
  await answered(it, 100, 1_000);
  it.clock.refresh();
  jest.advanceTimersByTime(60_001);
  it.clock.refresh();
  expect(it.questions).toHaveLength(2);
});

test("after a sleep the old time is not used, nor an answer to a question from before it", async () => {
  const { clock, questions, answer } = rig();
  clock.ask();
  await answer(at(50_000));
  clock.ask();
  sleep(3_600_000);
  expect(clock.time).toBeUndefined();
  await answer(at(50_010), 1);
  expect([clock.time, questions.length]).toEqual([undefined, 3]);
  await answer(at(3_650_000));
  expect(clock.time?.of(momentNow())).toBe(3_650_000);
});

test("a key from before a sleep keeps its age", async () => {
  const { clock, answer } = rig();
  const key = momentNow();
  sleep(20_000);
  clock.ask();
  await answer(at(90_000));
  expect(clock.time?.of(key)).toBe(70_000);
});

for (const [what, value] of [
  ["none", null],
  ["one without a core", { v: 1, core: "", now: 5 }],
] as const) {
  test(`a host whose clock is ${what} has none, and that is an answer`, async () => {
    const { clock, answer, events } = rig();
    clock.ask();
    await answer(value);
    expect([clock.time, events]).toEqual([null, ["answered"]]);
  });
}

test("without an answer for 10 s it asks anew, and takes only the answer to the last question", async () => {
  const { clock, answer, questions, events } = rig();
  clock.ask();
  jest.advanceTimersByTime(10_000);
  expect(questions).toHaveLength(2);
  await answer(at(1), 0);
  expect(events).toEqual([]);
  await answer(at(500));
  expect([events, clock.time?.of(momentNow())]).toEqual([["answered"], 500]);
  jest.advanceTimersByTime(20_000);
  expect(questions).toHaveLength(2);
});

test("a host that answers with an error of another kind has no clock: its input goes as before", async () => {
  const { clock, questions, events } = rig();
  clock.ask();
  questions[0]?.reject(rpcError("machine_unknown"));
  await settled();
  expect([clock.time, events]).toEqual([null, ["answered"]]);
});

test("a question that fails with the machine's line: whoever waits is told a second later, to ask again", async () => {
  const { clock, questions, events } = rig();
  clock.ask();
  questions[0]?.reject(rpcError("unavailable"));
  await settled();
  jest.advanceTimersByTime(999);
  expect([clock.time, events]).toEqual([undefined, []]);
  jest.advanceTimersByTime(1);
  expect(events).toEqual(["answered"]);
});

test("a question that fails is no answer, and the next one goes out", async () => {
  const { clock, questions, events } = rig();
  clock.ask();
  questions[0]?.reject(new Error("the machine's line is down"));
  await settled();
  clock.ask();
  expect([events, questions.length]).toEqual([[], 2]);
});

test("a first answer that took long makes keys look old: while the person types the clock is asked again, every 5 s, until one is quick", async () => {
  const it = rig();
  await answered(it, 9_000, 1_000);
  it.clock.refresh();
  expect(it.questions).toHaveLength(2);
  jest.advanceTimersByTime(2_000);
  await it.answer(at(12_000));
  it.clock.refresh();
  expect(it.questions).toHaveLength(2);
  jest.advanceTimersByTime(3_000);
  it.clock.refresh();
  expect(it.questions).toHaveLength(3);
  jest.advanceTimersByTime(100);
  await it.answer(at(20_000));
  jest.advanceTimersByTime(1_001);
  expect(it.clock.time?.of(momentNow())).toBe(21_001);
  jest.advanceTimersByTime(30_000);
  it.clock.refresh();
  expect(it.questions).toHaveLength(3);
});

test("a clock that no newer answer betters is still asked once a minute, not behind every key", async () => {
  const it = rig();
  await answered(it, 10, 1_000);
  jest.advanceTimersByTime(60_001);
  it.clock.refresh();
  jest.advanceTimersByTime(900);
  await it.answer(at(5));
  it.clock.refresh();
  jest.advanceTimersByTime(59_000);
  it.clock.refresh();
  expect(it.questions).toHaveLength(2);
  jest.advanceTimersByTime(1_001);
  it.clock.refresh();
  expect(it.questions).toHaveLength(3);
});

test("a new answer never makes keys look older, not even one that came quicker: what the old one proved still holds", async () => {
  const it = rig();
  // Its 900 ms were all on the way there: the time in it is right.
  await answered(it, 900, 1_900);
  // The next was quicker, but spent its 800 ms on the way back.
  await answered(it, 800, 1_900);
  jest.advanceTimersByTime(1_001);
  const now = it.clock.time?.of(momentNow()) ?? 0;
  expect(now).toBeGreaterThan(3_700);
  expect(now).toBeLessThanOrEqual(3_701);
});

test("a host whose computer was suspended has a clock that stood still: the next answer shows it, and keys are not from its future", async () => {
  const it = rig();
  await answered(it, 100, 50_000);
  jest.advanceTimersByTime(30_000);
  // Its line stood still and moves again. It was away for 20 s: a wait of 100 ms cannot be the reason.
  it.clock.recheck(true);
  jest.advanceTimersByTime(100);
  await it.answer(at(60_100));
  expect(it.clock.time?.of(momentNow())).toBe(60_100);
});

test("a clock that is not known, or a host without one, is not read again only because its line moves", async () => {
  const it = rig();
  it.clock.recheck(true);
  expect(it.questions).toHaveLength(0);
  it.clock.ask();
  await it.answer(null);
  it.clock.recheck(true);
  expect(it.questions).toHaveLength(1);
});

test("a machine that can be reached is asked for its clock once, however often it is listed", async () => {
  const asked: unknown[] = [];
  const connection = {
    onClose: () => () => undefined,
    call: (_: string, { on }: { readonly on?: string }) => {
      asked.push(on);
      return Promise.resolve({ value: null });
    },
  } as unknown as HcConnection;
  const clocks = new HostClocks();
  clocks.met(connection, [undefined]);
  clocks.met(connection, ["b"]);
  await settled();
  clocks.met(connection, ["b", "c"]);
  await settled();
  expect(asked).toEqual([undefined, "b", "c"]);
});

test("after a long silence no key goes by the old time: a suspended host would take it for younger than it is, or from its future", async () => {
  const it = rig();
  await answered(it, 100, 50_000);
  jest.advanceTimersByTime(30_000);
  it.clock.recheck(false);
  expect(it.clock.time).toBeUndefined();
  jest.advanceTimersByTime(100);
  await it.answer(at(50_200));
  expect(it.clock.time?.of(momentNow())).toBe(50_200);
});

test("after a short one the old time is good until the new one comes: a slow line must not hold every key", async () => {
  const it = rig();
  await answered(it, 100, 50_000);
  jest.advanceTimersByTime(3_000);
  it.clock.recheck(true);
  expect(it.clock.time?.of(momentNow())).toBe(53_000);
});

/** Reads a clock that is read `readAt` (0 to 1) into the answer's way of `wayMs`, and has stood still for `stoodMs` so far. */
async function read({ answer }: ReturnType<typeof rig>, wayMs: number, readAt: number, stoodMs: number): Promise<void> {
  jest.advanceTimersByTime(wayMs * readAt);
  const now = performance.now() - stoodMs + 50_000;
  jest.advanceTimersByTime(wayMs * (1 - readAt));
  await answer(at(now));
}

test("how long a clock stood still is never said too short, whenever in the two answers' ways it was read, nor by more than those ways", async () => {
  const wrong: string[] = [];
  for (const stoodMs of [0, 200, 1_100, 5_000])
    for (const [firstWay, nextWay] of [
      [20, 20],
      [400, 30],
      [30, 400],
    ] as const)
      for (const firstAt of [0, 1])
        for (const nextAt of [0, 1]) {
          const it = rig();
          it.clock.ask();
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await read(it, firstWay, firstAt, 0);
          jest.advanceTimersByTime(5_000);
          const key = momentNow();
          jest.advanceTimersByTime(12_000);
          const stood = it.clock.stoodFor(key);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await read(it, nextWay, nextAt, stoodMs);
          // oxlint-disable-next-line no-await-in-loop -- as above
          const { atMostMs, surely } = await stood;
          if (
            atMostMs < stoodMs ||
            atMostMs > stoodMs + 2 * (firstWay + nextWay) + 60 ||
            (surely && stoodMs < 1_000) ||
            (!surely && stoodMs === 5_000)
          )
            wrong.push(JSON.stringify({ stoodMs, firstWay, nextWay, firstAt, nextAt, atMostMs, surely }));
        }
  expect(wrong).toEqual([]);
});

const NOT_KNOWN = { atMostMs: Number.POSITIVE_INFINITY, surely: false };
for (const [what, then] of [
  ["its line is gone", async (it) => (it.questions.at(-1)?.reject(rpcError("unavailable")), settled())],
  ["the connection ends", async (it) => (it.clock.end(), settled())],
  ["another core answers", async (it) => it.answer({ v: 1, core: "22d1f2a3b4c5d6e7", now: 63_000 })],
] as [string, (it: ReturnType<typeof rig>) => Promise<void>][])
  test(`how long the clock stood still is asked, and ${what}: nobody knows, and whoever asked hears that`, async () => {
    const it = rig();
    await answered(it, 20, 50_000);
    const key = momentNow();
    jest.advanceTimersByTime(13_000);
    const stood = it.clock.stoodFor(key);
    await then(it);
    expect(await stood).toEqual(NOT_KNOWN);
  });

test("a clock never read before the key: nobody knows how long it stood still", async () => {
  const it = rig();
  const key = momentNow();
  jest.advanceTimersByTime(13_000);
  const stood = it.clock.stoodFor(key);
  await it.answer(at(63_000));
  expect(await stood).toEqual(NOT_KNOWN);
});

test("an answer that stood on the line itself says too little of how long the clock stood still: it is asked once more", async () => {
  const it = rig();
  await answered(it, 20, 50_000);
  const key = momentNow();
  it.clock.ask();
  jest.advanceTimersByTime(13_000);
  const stood = it.clock.stoodFor(key);
  await it.answer(at(50_010));
  await answered(it, 30, 63_030);
  expect((await stood).atMostMs).toBeLessThan(150);
});
