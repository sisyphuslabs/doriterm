import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import { HcRpcError, INPUT_PIECE_BYTES } from "@doriface/protocol";
import { type SessionInput, sessionInput } from "../connection/session-input.ts";
import { UnprovenLinks } from "../connection/wake.ts";
import { HeldInput, HOLD_MS, type InputSink } from "./held-input.ts";
import { MachineLines } from "./machine-lines.ts";
import { endLines, sessionLink } from "./session-link.test-support.ts";
import { typingOf, typingStates } from "./typing-state.ts";

afterAll(endLines);

// #5328: a shell that gets a Ctrl+C and the next key in one instant keeps its half line, and the new command goes on with
// it. So what is typed behind a Ctrl+C stays here until the terminal's core has answered a question asked right behind it.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  typingStates.keepOf(new Set());
});

const TRIP_MS = 100;
const rpcError = (kind: string): HcRpcError => new HcRpcError({ code: -32000, message: kind, data: { kind } });
let terminals = 0;

/** A terminal whose core answers `TRIP_MS` after it is asked, unless the line stalls. */
type Answer = (settle: PromiseWithResolvers<unknown>) => void;
const inTime: Answer = (settle) => setTimeout(settle.resolve, TRIP_MS);
async function terminal(machine?: string, used = true, keepsApart = false) {
  const address = `t-signal-${(terminals += 1)}`;
  const took: string[] = [];
  const asked: (string | undefined)[] = [];
  let answer = inTime;
  const connection = sessionLink((of) => {
    asked.push(of);
    const settle = Promise.withResolvers<unknown>();
    answer(settle);
    return settle.promise;
  });
  const open: InputSink = {
    write: (data, _person, between) => {
      took.push(String(data));
      for (let at = INPUT_PIECE_BYTES; at < String(data).length; at += INPUT_PIECE_BYTES) between?.();
      return true;
    },
  };
  let sink: InputSink | null = open;
  const links = new UnprovenLinks();
  const held = new HeldInput(
    links,
    () => connection,
    () => sink,
    {
      lines: new MachineLines(),
      machine: () => machine,
      dropped: () => undefined,
      typing: typingOf(() => address),
      marks: { ready: () => true, keepsApart, repainted: false, lineDown: () => undefined },
    },
  );
  held.watch();
  const it = {
    held,
    took,
    asked,
    type: (text: string) => [...text].forEach((key) => held.send(key)),
    why: () => typingStates.of(address)?.hold?.why,
    inDoubt: () => typingStates.of(address)?.clearInDoubt,
    answers: (as: Answer) => (answer = as),
    pass: async (ms: number) => {
      for (let left = ms; left >= 0; left -= 10) {
        jest.advanceTimersByTime(left === 0 ? 0 : Math.min(10, left));
        // oxlint-disable-next-line no-await-in-loop -- an answer is heard between two steps of the clock
        await Promise.resolve().then(() => undefined);
      }
    },
    session: () => sessionInput.get(connection) as SessionInput,
    failAll: (): void => undefined,
    close: () => (sink = null),
    reopen: () => {
      sink = open;
      held.drainTo(open);
    },
  };
  if (!used) return it;
  // The line's usual round trip is known from the typing before.
  it.type("half ");
  await it.pass(2_000);
  took.length = 0;
  asked.length = 0;
  return it;
}

for (const [name, key] of [
  ["Ctrl+C", "\u0003"],
  ["Ctrl+Z", "\u001a"],
  ["Ctrl+\\", "\u001c"],
] as const)
  for (const machine of [undefined, "rack"])
    test(`${name} on ${machine ?? "the page's own computer"}: asked at once there, and what follows goes 100 ms after the answer`, async () => {
      const it = await terminal(machine);
      it.type(`${key}ls`);
      expect([it.took, it.asked]).toEqual([[key], [machine]]);
      await it.pass(TRIP_MS + 90);
      expect(it.took).toEqual([key]);
      await it.pass(20);
      expect(it.took).toEqual([key, "l", "s"]);
      expect(it.held.held).toBe(false);
    });

test("typed slower than that, nothing waits", async () => {
  const it = await terminal();
  it.type("\u0003");
  await it.pass(TRIP_MS + 110);
  it.type("l");
  expect(it.took).toEqual(["\u0003", "l"]);
});

test("Ctrl+C held down goes through, each at once; what follows waits for the last", async () => {
  const it = await terminal();
  for (let n = 0; n < 5; n += 1) {
    it.type("\u0003");
    expect(it.took).toHaveLength(n + 1);
    // oxlint-disable-next-line no-await-in-loop -- one after another, as a key repeats
    await it.pass(30);
  }
  it.type("j");
  expect(it.took).toHaveLength(5);
  await it.pass(TRIP_MS + 80);
  expect(it.took.at(-1)).toBe("j");
});

test("what was kept goes as it was typed, never as one piece a program takes for a paste; long pauses are cut to 50 ms", async () => {
  const it = await terminal();
  it.type("\u0003");
  for (const [key, after] of [
    ["y", 0],
    ["e", 20],
    ["s", 20],
    ["\r", 60],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    if (after > 0) await it.pass(after);
    it.type(key);
  }
  expect(it.took).toEqual(["\u0003"]);
  const gone: number[] = [];
  for (let ms = 0; ms < 200; ms += 10) {
    const before = it.took.length;
    // oxlint-disable-next-line no-await-in-loop -- step by step
    await it.pass(10);
    if (it.took.length > before) gone.push(ms);
  }
  expect(it.took.join("")).toBe("\u0003yes\r");
  const gaps = gone.slice(1).map((ms, n) => ms - (gone[n] ?? 0));
  expect(gaps).toEqual([20, 20, 50]);
});

test("a key held down behind a Ctrl+C never falls further behind", async () => {
  const it = await terminal();
  it.type("\u0003");
  let most = 0;
  for (let n = 0; n < 60; n += 1) {
    it.type("j");
    most = Math.max(most, it.held.pending.length);
    // oxlint-disable-next-line no-await-in-loop -- as a key repeats
    await it.pass(30);
  }
  expect(most).toBeLessThanOrEqual(8);
  await it.pass(500);
  expect(it.took.join("")).toBe(`\u0003${"j".repeat(60)}`);
});

test("a break holds the answer up: what was typed behind the Ctrl+C never goes, however young it is, and it is told", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 500));
  it.type("half \u0003ls\r");
  await it.pass(2_000);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
  it.took.length = 0;
  it.type("ls\r");
  expect(it.took).toEqual([]);
  it.held.typeOn();
  it.type("ls");
  expect(it.took).toEqual(["l", "s"]);
});

test("the line closes before the answer comes: what was typed behind the Ctrl+C is not sent into the next stream", async () => {
  const it = await terminal();
  it.answers(() => undefined);
  it.type("\u0003ls\r");
  it.close();
  it.held.ended();
  it.reopen();
  await it.pass(HOLD_MS);
  expect([it.took, it.why()]).toEqual([["\u0003"], "unknown"]);
});

test("a core that answers with an error has answered; one that is not there has not", async () => {
  const older = await terminal();
  older.answers((settle) => setTimeout(() => settle.reject(rpcError("invalid_params")), TRIP_MS));
  older.type("\u0003l");
  await older.pass(TRIP_MS + 110);
  expect(older.took).toEqual(["\u0003", "l"]);
  const gone = await terminal("rack");
  gone.answers((settle) => setTimeout(() => settle.reject(rpcError("unavailable")), TRIP_MS));
  gone.type("\u0003l");
  await gone.pass(TRIP_MS + 110);
  expect([gone.took, gone.held.held]).toEqual([["\u0003"], true]);
});

test("behind a paste of several pieces that is not known to be there, Ctrl+C and what follows go as they come", async () => {
  const it = await terminal();
  it.answers(() => undefined);
  it.held.send("x".repeat(INPUT_PIECE_BYTES + 1), "paste");
  it.type("\u0003ls");
  expect(it.took.slice(1)).toEqual(["\u0003", "l", "s"]);
});

test("a half line, Ctrl+C and a new command typed into a break: the first two go apart, the command is told", async () => {
  const it = await terminal();
  it.close();
  it.type("half \u0003ls\r");
  expect(it.why()).toBe("behind signal");
  it.reopen();
  expect(it.took.join("")).toBe("half ");
  await it.pass(TRIP_MS + 90);
  expect(it.took.join("")).toBe("half ");
  await it.pass(20);
  expect(it.took.join("")).toBe("half \u0003");
});

test("a break more than a minute after the quickest answer is one all the same", async () => {
  const it = await terminal();
  await it.pass(61_000);
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("half \u0003ls\r");
  await it.pass(6_000);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("a line that is slower for good is told once at most, then it is usual", async () => {
  const it = await terminal();
  await it.pass(61_000);
  it.answers((settle) => setTimeout(settle.resolve, 500));
  it.type("a");
  await it.pass(2_000);
  it.type("\u0003l");
  await it.pass(700);
  expect(it.took).toEqual(["a", "\u0003", "l"]);
});

test("a line of 450 ms there and back is well: what is typed behind Ctrl+C goes", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 450));
  for (let n = 0; n < 9; n += 1) {
    it.type("a");
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await it.pass(1_500);
  }
  it.took.length = 0;
  it.type("half \u0003ls");
  await it.pass(600);
  expect([it.took.join(""), it.held.held]).toEqual(["half \u0003ls", false]);
});

test("nothing is usual before the first answer: a quick one is taken for that, one of 300 ms is refused with a word", async () => {
  for (const [ms, goes] of [
    [200, true],
    [300, false],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    const it = await terminal(undefined, false);
    it.answers((settle) => setTimeout(settle.resolve, ms));
    it.type("half \u0003ls");
    // oxlint-disable-next-line no-await-in-loop -- as above
    await it.pass(600);
    expect([it.took.join(""), it.why()]).toEqual(
      goes ? ["half \u0003ls", undefined] : ["half \u0003", "behind signal"],
    );
  }
});

test("half a line and the Ctrl+C stand in one break, and both answers come at its end: the command behind them is told", async () => {
  const it = await terminal();
  const waiting: (() => void)[] = [];
  it.answers((settle) => waiting.push(() => settle.resolve(null)));
  it.type("half ");
  await it.pass(400);
  it.type("\u0003ls\r");
  await it.pass(120);
  for (const answer of waiting.splice(0)) answer();
  it.answers(inTime);
  await it.pass(300);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("the line closes and is back at once with the same session: what was typed behind the Ctrl+C is told, however short that was", async () => {
  const it = await terminal();
  it.type("half \u0003ls\r");
  await it.pass(20);
  it.session().lineLost();
  await it.pass(30);
  it.session().lineBack();
  await it.pass(400);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("Send Ctrl+C, then type on: what is typed right behind the button waits like behind the key", async () => {
  const it = await terminal();
  it.held.unconfirmed();
  it.held.interruptAndTypeOn();
  it.type("ls");
  expect(it.took).toEqual(["\u0003"]);
  await it.pass(TRIP_MS + 110);
  expect([it.took.join(""), it.held.held]).toEqual(["\u0003ls", false]);
});

test("a key that would wait for the answer behind a Ctrl+C is not shown as written at once", async () => {
  const it = await terminal();
  expect(it.held.ready()).toBe(true);
  it.type("\u0003");
  expect(it.held.ready()).toBe(false);
  await it.pass(TRIP_MS + 110);
  expect(it.held.ready()).toBe(true);
});

for (const [what, end] of [
  ["ended", (held) => held.ended()],
  ["refused what was typed", (held) => held.refused(null, "not sent")],
] as [string, (held: HeldInput) => void][])
  test(`the stream ${what} while a Ctrl+C is asked about: in the next one, typed on, nothing waits for that answer`, async () => {
    const it = await terminal();
    it.answers(() => undefined);
    it.type("\u0003");
    end(it.held);
    it.held.typeOn();
    it.type("l");
    expect(it.took).toEqual(["\u0003", "l"]);
  });

test("a paste behind a Ctrl+C whose answer never comes is told after 10 s, not kept", async () => {
  const it = await terminal();
  it.answers(() => undefined);
  it.type("\u0003");
  it.held.send("a command", "paste");
  await it.pass(HOLD_MS + 100);
  expect([it.took, it.held.pending.length, it.why()]).toEqual([["\u0003"], 0, "not sent"]);
});

for (const [what, breaks] of [
  [
    "the session's line was lost for 5 s",
    async (it) => {
      it.session().lineLost();
      await it.pass(5_000);
      it.session().lineBack();
    },
  ],
  [
    "the question behind it failed with the machine's line after 5 s",
    async (it) => {
      await it.pass(5_000);
      it.failAll();
    },
  ],
] as [string, (it: Awaited<ReturnType<typeof terminal>>) => Promise<void>][])
  test(`half a line had no answer yet as ${what}: a Ctrl+C typed when that is over is not held up by it`, async () => {
    const it = await terminal("rack");
    const waiting: PromiseWithResolvers<unknown>[] = [];
    it.answers((settle) => waiting.push(settle));
    it.failAll = () => waiting.splice(0).forEach((settle) => settle.reject(rpcError("unavailable")));
    it.type("half ");
    await it.pass(400);
    await breaks(it);
    it.answers(inTime);
    await it.pass(50);
    it.took.length = 0;
    it.type("\u0003ls");
    await it.pass(TRIP_MS + 110);
    expect([it.took.join(""), it.why()]).toEqual(["\u0003ls", undefined]);
  });

test("the half line is known to be there: the Ctrl+C comes alone, and what follows it goes, however long a break holds the answer up", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("\u0003ls\r");
  await it.pass(4_900);
  expect([it.took.join(""), it.held.held]).toEqual(["\u0003", false]);
  await it.pass(400);
  expect([it.took.join(""), it.held.held]).toEqual(["\u0003ls\r", false]);
});

test("the same with the line lost and back in between", async () => {
  const it = await terminal();
  it.type("\u0003ls\r");
  await it.pass(20);
  it.session().lineLost();
  await it.pass(3_000);
  it.session().lineBack();
  await it.pass(400);
  expect([it.took.join(""), it.held.held]).toEqual(["\u0003ls\r", false]);
});

test("an echo is no proof that the half line is there: without an answer behind it the command is told", async () => {
  const it = await terminal();
  const waiting: PromiseWithResolvers<unknown>[] = [];
  it.answers((settle) => waiting.push(settle));
  it.type("half ");
  await it.pass(400);
  it.session().heard();
  it.type("\u0003ls\r");
  await it.pass(2_000);
  for (const settle of waiting.splice(0)) settle.resolve(null);
  await it.pass(400);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("a command typed into a break of 13 s behind a Ctrl+C that came alone is not sent, and it is told", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 13_000));
  it.type("\u0003ls\r");
  await it.pass(13_500);
  expect([it.took, it.why()]).toEqual([["\u0003"], "not sent"]);
});

test("the line is lost for good with the Ctrl+C on it: nothing behind it goes before the core has answered for that key", async () => {
  const it = await terminal();
  it.answers(() => undefined);
  it.type("\u0003ls\r");
  await it.pass(200);
  it.session().lineLost();
  await it.pass(3_000);
  it.session().lineBack();
  await it.pass(6_000);
  expect(it.took).toEqual(["\u0003"]);
});

test("typed all through a break, its last letter just before the Ctrl+C at its end: all of it came in one instant, and the command is told", async () => {
  const it = await terminal();
  const waiting: PromiseWithResolvers<unknown>[] = [];
  it.answers((settle) => waiting.push(settle));
  it.type("ha");
  await it.pass(3_000);
  it.type("lf \u0003ls\r");
  await it.pass(50);
  for (const settle of waiting.splice(0)) settle.resolve(null);
  it.answers(inTime);
  await it.pass(400);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("half a line in front, and the question behind the Ctrl+C fails at once with the machine's line: the command is told", async () => {
  const it = await terminal("rack");
  it.answers((settle) => setTimeout(() => settle.reject(rpcError("unavailable")), 20));
  it.type("half \u0003ls\r");
  await it.pass(400);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("what the line took more than a minute ago is not usual any more", async () => {
  const it = await terminal();
  await it.pass(61_000);
  it.answers((settle) => setTimeout(settle.resolve, 500));
  it.type("a");
  await it.pass(2_000);
  it.type("half \u0003l");
  await it.pass(1_000);
  expect([it.took.join(""), it.held.held]).toEqual(["ahalf \u0003l", false]);
});

test("half a line that was pasted stands in front of the Ctrl+C like a typed one: in one instant with it, the command is told", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.held.send("half ", "paste");
  it.type("\u0003ls\r");
  expect(it.took).toEqual(["half ", "\u0003"]);
  await it.pass(6_000);
  expect([it.took, it.why()]).toEqual([["half ", "\u0003"], "behind signal"]);
});

test("a pasted half line that is known to be there: the command behind the Ctrl+C goes", async () => {
  const it = await terminal();
  it.held.send("half ", "paste");
  await it.pass(2_000);
  it.took.length = 0;
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("\u0003ls\r");
  await it.pass(5_400);
  expect([it.took.join(""), it.held.held]).toEqual(["\u0003ls\r", false]);
});

test("pasted and then typed on in front of the Ctrl+C: the older one counts", async () => {
  const it = await terminal();
  const waiting: PromiseWithResolvers<unknown>[] = [];
  it.answers((settle) => waiting.push(settle));
  it.held.send("ha", "paste");
  await it.pass(3_000);
  it.type("lf \u0003ls\r");
  await it.pass(50);
  for (const settle of waiting.splice(0)) settle.resolve(null);
  it.answers(inTime);
  await it.pass(400);
  expect([it.took.join(""), it.why()]).toEqual(["half \u0003", "behind signal"]);
});

test("a half line pasted into a break, a Ctrl+C and a command: the paste and the Ctrl+C go apart, the command is told", async () => {
  const it = await terminal();
  it.close();
  it.held.send("half ", "paste");
  it.type("\u0003ls\r");
  expect(it.why()).toBe("behind signal");
  it.reopen();
  expect(it.took).toEqual(["half "]);
  await it.pass(TRIP_MS + 110);
  expect(it.took).toEqual(["half ", "\u0003"]);
});

for (const [what, then] of [
  ["a command typed right behind it", (it) => it.type("ls\r")],
  ["nothing typed yet, a command when it is over", async (it) => (await it.pass(8_000), it.type("ls\r"))],
] as [string, (it: Awaited<ReturnType<typeof terminal>>) => unknown][])
  test(`half a line and a Ctrl+C came in one instant, ${what}: it is not sent, and the line counts as standing there`, async () => {
    const it = await terminal();
    it.answers((settle) => setTimeout(settle.resolve, 5_000));
    it.type("half \u0003");
    await then(it);
    await it.pass(6_000);
    expect([it.took.join(""), it.why(), it.held.lineBegun]).toEqual(["half \u0003", "behind signal", true]);
    // As the notice offers: Ctrl+C once more, which comes alone, and the command behind it.
    it.answers(inTime);
    it.held.interruptAndTypeOn();
    it.type("ls\r");
    await it.pass(TRIP_MS + 300);
    expect([it.took.join(""), it.held.held, it.held.lineBegun]).toEqual(["half \u0003\u0003ls\r", false, false]);
  });

test("half a line and a Ctrl+C came in one instant, and a second Ctrl+C alone: what is typed then goes", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("half \u0003");
  await it.pass(6_000);
  it.answers(inTime);
  it.type("\u0003");
  await it.pass(500);
  it.type("ls");
  expect([it.took.join(""), it.held.held]).toEqual(["half \u0003\u0003ls", false]);
});

test("while it is not known that the Ctrl+C cleared the line, no key is shown as written at once, and typing on ends that", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("half \u0003");
  await it.pass(6_000);
  expect(it.held.ready()).toBe(false);
  it.type("l");
  it.held.typeOn();
  expect(it.held.ready()).toBe(true);
  it.type("s");
  expect(it.took.at(-1)).toBe("s");
});

test("the stream ends with half a line and a Ctrl+C in doubt: the notice offers the Ctrl+C, and a new program has no such line", async () => {
  const it = await terminal();
  it.answers(() => undefined);
  it.type("half \u0003");
  it.held.ended();
  expect([it.why(), it.held.lineBegun, it.inDoubt()]).toEqual(["unknown", true, true]);
  it.held.typeOn();
  expect(it.inDoubt()).toBe(false);
  it.type("l");
  expect(it.took.at(-1)).toBe("l");
  const other = await terminal();
  other.answers((settle) => setTimeout(settle.resolve, 5_000));
  other.type("half \u0003");
  await other.pass(6_000);
  other.held.lost([], "restarted");
  other.type("ls");
  expect(other.took.slice(-2)).toEqual(["l", "s"]);
});

test("the first key typed in that doubt brings the notice at once, and is one of those that were not sent", async () => {
  const it = await terminal();
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("half \u0003");
  await it.pass(6_000);
  expect(it.held.held).toBe(false);
  it.type("l");
  expect([it.why(), it.took.at(-1), it.held.pending.length]).toEqual(["behind signal", "\u0003", 0]);
});

test("Ctrl+C right behind keys all day long on a sound line, as in an editor or a pager: no notice, and everything goes", async () => {
  const it = await terminal("rack");
  for (let n = 0; n < 40; n += 1) {
    it.type("jj\u0003");
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await it.pass(n % 2 === 0 ? 40 : 700);
  }
  await it.pass(2_000);
  expect([it.took.join(""), it.held.held, it.held.ready()]).toEqual(["jj\u0003".repeat(40), false, true]);
});

test("the Ctrl+C the notice offers is lost with the machine's line: the doubt stays, and what follows is told", async () => {
  const it = await terminal("rack");
  it.answers((settle) => setTimeout(settle.resolve, 5_000));
  it.type("half \u0003ls\r");
  await it.pass(6_000);
  it.answers((settle) => setTimeout(() => settle.reject(rpcError("unavailable")), 20));
  it.held.interruptAndTypeOn();
  await it.pass(200);
  it.type("ls\r");
  expect([it.took.join(""), it.why(), it.held.lineBegun]).toEqual(["half \u0003\u0003", "behind signal", true]);
});

const SLOW: Answer = (settle) => setTimeout(settle.resolve, TRIP_MS + 400);

for (const machine of [undefined, "rack"])
  test(`keys that leave nothing at a prompt stand in front of a signal on a slow answer (${machine ?? "own computer"}): all go`, async () => {
    const it = await terminal(machine);
    it.type("\r");
    await it.pass(2_000);
    it.answers(SLOW);
    for (const key of ["\u0003", "\u0004", "\u001a", "\u001c", "\u000c"]) {
      it.type(key);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await it.pass(700);
      it.type("\u0004");
    }
    await it.pass(3_000);
    expect([it.took.slice(-10).join(""), it.held.held]).toEqual([
      "\u0003\u0004\u0004\u0004\u001a\u0004\u001c\u0004\u000c\u0004",
      false,
    ]);
  });

test("half a line and Ctrl+D in front of a Ctrl+C on a slow answer: the line may stand there still, so what follows does not go", async () => {
  const it = await terminal();
  it.answers(SLOW);
  it.type("\u0004\u0003ls");
  await it.pass(3_000);
  expect([it.took.join(""), it.why()]).toEqual(["\u0004\u0003", "behind signal"]);
});

/** Of a terminal whose host keeps a signal key apart from the input around it (contract v1.17.2). */
const kept = () => terminal(undefined, true, true);
const stalls: Answer = () => undefined;

test("a host that keeps Ctrl+C apart: what is typed right behind it goes at once, on a line of any pace, without a word", async () => {
  const it = await kept();
  it.answers((settle) => setTimeout(settle.resolve, 900));
  it.type("ls\u0003pwd\r");
  expect(it.took.join("")).toBe("ls\u0003pwd\r");
  expect(it.held.ready()).toBe(true);
  await it.pass(2_000);
  expect([it.why(), it.inDoubt()]).toEqual([undefined, false]);
});

test("a half line, Ctrl+C and a new command typed into a break: with such a host all of it goes, in order, once the line is back", async () => {
  const it = await kept();
  it.close();
  it.type("rm -r \u0003ls\r");
  await it.pass(3_000);
  expect(it.took).toEqual([]);
  it.reopen();
  expect([it.took.join(""), it.why()]).toEqual(["rm -r \u0003ls\r", undefined]);
});

test("the connection ends before such a host has said that the Ctrl+C is there: the old line may stand, and that is told", async () => {
  const it = await kept();
  it.answers(stalls);
  it.type("rm -r \u0003");
  it.held.ended();
  expect([it.why(), it.inDoubt()]).toEqual(["unknown", true]);

  const there = await kept();
  there.type("rm -r \u0003");
  await there.pass(1_000);
  there.held.ended();
  expect([there.why(), there.inDoubt()]).toEqual([undefined, false]);
});
