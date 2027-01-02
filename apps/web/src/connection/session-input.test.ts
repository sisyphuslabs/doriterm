import { afterAll, afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { HeldInput, type InputSink } from "../terminal/held-input.ts";
import { MachineLines } from "../terminal/machine-lines.ts";
import { typingOf, typingStates } from "../terminal/typing-state.ts";
import { KEY_LATE_MS } from "./input-answers.ts";
import { SessionInput, sessionInput } from "./session-input.ts";
import { UnprovenLinks } from "./wake.ts";
import { endLines, ending } from "../terminal/session-link.test-support.ts";

afterAll(endLines);

// #5286, a line that went silent: what is typed into it is sealed in the session's records and would be sent again when
// the session is carried on. The host says which records it has; from there on nothing too old may go.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const PIECE = 16 * 1024;

/** A session that numbers its records, with terminals that write into it; `other` is what else goes out on it. */
function session(options: { readonly everyKey?: boolean } = {}) {
  let sent = 0;
  const connection = {} as HcConnection;
  const answers: (() => void)[] = [];
  let uploading = false;
  const input = ending(
    new SessionInput(
      () => sent,
      () => new Promise((answer) => answers.push(() => answer(undefined))),
      () => uploading,
      options.everyKey,
    ),
  );
  sessionInput.set(connection, input);
  /** Writes in pieces, as the stream does, with the page's turn between them. */
  const open: InputSink = {
    write: (data, _person, between) => {
      for (let at = 0; at < data.length; at += PIECE) {
        if (at > 0) between?.();
        sent += 1;
      }
      return true;
    },
  };
  const terminal = (address?: string, reachable = true) => {
    const notices: string[] = [];
    const held = new HeldInput(
      new UnprovenLinks(),
      () => connection,
      () => (reachable ? open : null),
      {
        lines: new MachineLines(),
        machine: () => undefined,
        dropped: (why) => notices.push(why),
        cameLate: () => notices.push("late"),
        ...(address === undefined ? {} : { typing: typingOf(() => address) }),
      },
    );
    held.watch();
    return { held, notices };
  };
  return { input, terminal, other: () => (sent += 1), answers, upload: (on: boolean) => (uploading = on) };
}

test("keys typed 1 s and 38 s into a silence of 43 s: neither goes, and there is one notice", () => {
  const { input, terminal, other } = session();
  const { held, notices } = terminal();
  other();
  jest.advanceTimersByTime(1_000);
  held.send("x");
  jest.advanceTimersByTime(37_000);
  held.send("\r");
  jest.advanceTimersByTime(5_000);
  expect(input.endsAt(1)).toBe(1);
  expect(notices).toEqual(["expired"]);
  // The rest of the line, typed on without a pause, goes nowhere either.
  held.send("y");
  expect(held.pending).toEqual([]);
});

test("a silence of 5 s: the session is carried on with every key", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("l");
  held.send("s");
  jest.advanceTimersByTime(5_000);
  expect([input.endsAt(0), notices]).toEqual([null, []]);
});

test("a key the host has is not told as not sent, however old it is", async () => {
  const { input, terminal, other } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(5 * KEY_LATE_MS);
  other();
  expect(input.endsAt(1)).toBeNull();
  await Promise.resolve();
  // Late it may well be: the line kept its question for 50 s.
  expect(notices).toEqual(["late"]);
});

test("what stands before the old key still goes, and every terminal with input from there on is told once", () => {
  const { input, terminal, other } = session();
  const [first, second, third] = [terminal(), terminal(), terminal()];
  other();
  other();
  first.held.send("old");
  jest.advanceTimersByTime(KEY_LATE_MS);
  second.held.send("fresh");
  second.held.send("fresh too");
  third.held.send("answer", "answer");
  expect(input.endsAt(0)).toBe(2);
  expect([first.notices, second.notices, third.notices]).toEqual([["expired"], ["expired"], []]);
});

test("a paste alone is carried on after 45 s, whole", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("a paste", "paste");
  jest.advanceTimersByTime(45_000);
  expect([input.endsAt(0), notices]).toEqual([null, []]);
});

test("a paste in front of a key that is too old, in its terminal or another: the paste goes, the key does not", () => {
  const { input, terminal } = session();
  const [same, other] = [terminal(), terminal()];
  same.held.send("a paste", "paste");
  other.held.send("another paste", "paste");
  same.held.send("\r");
  jest.advanceTimersByTime(45_000);
  expect(input.endsAt(0)).toBe(2);
  expect([same.notices, other.notices]).toEqual([["expired"], []]);
});

test("mouse reports alone end no session and are told to nobody", () => {
  const { input, terminal, answers } = session();
  const { held, notices } = terminal();
  for (let at = 0; at < 45; at += 1) {
    held.send("\u001b[<64;3;4M", "pointer");
    jest.advanceTimersByTime(1_000);
  }
  expect([input.endsAt(0), notices, answers]).toEqual([null, [], []]);
});

/** Lets the answers given so far be acted on. */
const settle = (): Promise<void> =>
  Promise.resolve()
    .then(() => undefined)
    .then(() => undefined)
    .then(() => undefined);

test("a line that stalls and goes on by itself: the key it delivered late is told, once", async () => {
  const { terminal, answers } = session();
  const { held, notices } = terminal();
  held.send("l");
  held.send("\r");
  jest.advanceTimersByTime(20_000);
  answers[0]?.();
  await settle();
  expect(notices).toEqual(["late"]);
  // Nothing was dropped, so what is typed next goes out at once.
  held.send("x");
  expect(held.pending).toEqual([]);
});

test("a line that answers in time says nothing, and typing on costs one question a second at most", async () => {
  const { terminal, answers } = session();
  const { held, notices } = terminal();
  for (let at = 0; at < 30; at += 1) {
    held.send("x");
    jest.advanceTimersByTime(100);
    answers.at(-1)?.();
    // oxlint-disable-next-line no-await-in-loop -- one key after the other
    await settle();
  }
  expect(notices).toEqual([]);
  expect(answers.length).toBeLessThanOrEqual(4);
});

for (const { what, enter } of [
  { what: "Enter", enter: "\r" },
  { what: "Enter as the kitty protocol writes it", enter: "\u001b[13u" },
  { what: "Enter with Caps Lock on, as the kitty protocol writes it", enter: "\u001b[13;65u" },
  { what: "a line sent whole", enter: "echo hi\r" },
])
  test(`${what} within a second of an answer is asked for at once: a connection that ends then leaves it in no doubt (#5539)`, async () => {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("l");
    jest.advanceTimersByTime(8);
    answers.shift()?.();
    await settle();
    jest.advanceTimersByTime(300);
    held.send("s");
    jest.advanceTimersByTime(8);
    // A letter waits for its turn, and the Enter does not wait with it.
    expect(answers).toHaveLength(0);
    held.send(enter);
    jest.advanceTimersByTime(8);
    expect(answers).toHaveLength(1);
    answers.shift()?.();
    await settle();
    held.ended();
    expect([held.held, notices]).toEqual([false, []]);
    // The question that the letter had booked is not asked as well.
    jest.advanceTimersByTime(5_000);
    expect(answers).toHaveLength(0);
  });

test("Enter behind a question that is still out is asked for as soon as that has its answer (#5539)", async () => {
  const { input, terminal, answers } = session();
  const { held } = terminal();
  held.send("l");
  jest.advanceTimersByTime(8);
  held.send("\r");
  jest.advanceTimersByTime(8);
  expect(answers).toHaveLength(1);
  answers.shift()?.();
  await settle();
  jest.advanceTimersByTime(8);
  expect(answers).toHaveLength(1);
  // Unanswered it stays in doubt, whatever the terminal has printed.
  input.heard();
  held.ended();
  expect(held.held).toBe(true);
});

test("a paste is asked for once, so that a key long after it is judged again; the terminal's own answers ask nothing", () => {
  const { terminal, answers } = session();
  const { held } = terminal();
  held.send("\u001b[?62c", "answer");
  expect(answers).toEqual([]);
  held.send("a paste", "paste");
  jest.advanceTimersByTime(10);
  expect(answers).toHaveLength(1);
});

test("an answer that waited out a break says nothing: the host had the keys, or the resume has judged them", async () => {
  const { input, terminal, answers } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(20);
  input.lineLost();
  jest.advanceTimersByTime(20_000);
  expect(input.endsAt(1)).toBeNull();
  answers[0]?.();
  await settle();
  expect(notices).toEqual([]);
});

test("a session that ended at a key sends nothing more, however often it is asked again", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("a paste", "paste");
  held.send("x");
  jest.advanceTimersByTime(KEY_LATE_MS);
  expect(input.endsAt(0)).toBe(1);
  // The link broke again before the paste was through: the next try, if there is one, must not send the key after all.
  expect([input.endsAt(0), input.endsAt(1), input.endsAt(2)]).toEqual([1, 1, 2]);
  expect(notices).toEqual(["expired"]);
});

test("a key behind a large paste or a file on a sound line takes long, and nothing is said", async () => {
  const { terminal, answers, upload } = session();
  const { held, notices } = terminal();
  held.send("x".repeat(16 * PIECE), "paste");
  held.send("\r");
  // A piece a second: slow, but it moves.
  for (const answer of answers) {
    if (answer === answers[5]) held.send("typed on");
    jest.advanceTimersByTime(1_000);
    answer();
    // oxlint-disable-next-line no-await-in-loop -- one answer after the other
    await settle();
  }
  upload(true);
  held.send("x");
  jest.advanceTimersByTime(16_000);
  upload(false);
  answers.at(-1)?.();
  await settle();
  expect(notices).toEqual([]);
  // Both are through now: a key that comes late after them is told again.
  jest.advanceTimersByTime(1_000);
  held.send("y");
  jest.advanceTimersByTime(16_000);
  answers.at(-1)?.();
  await settle();
  expect(notices).toEqual(["late"]);
});

test("a key is known to be there once a question asked behind it is answered, and not before", async () => {
  const { input, terminal, answers } = session();
  const { held } = terminal();
  held.send("a");
  const first = input.inputs;
  jest.advanceTimersByTime(20);
  held.send("b");
  const second = input.inputs;
  expect([input.arrived(first), input.arrived(second)]).toEqual([false, false]);
  answers[0]?.();
  await settle();
  // The answer to a question asked before "b" says nothing about it, however late it comes.
  expect([input.arrived(first), input.arrived(second)]).toEqual([true, false]);
  jest.advanceTimersByTime(1_000);
  answers[1]?.();
  await settle();
  expect(input.arrived(second)).toBe(true);
});

test("without a session to carry on no question waits for an answer: a key's doubt lasts one round trip", async () => {
  const { input, terminal, answers } = session({ everyKey: true });
  const { held } = terminal();
  held.send("a");
  jest.advanceTimersByTime(30);
  held.send("b");
  const second = input.inputs;
  jest.advanceTimersByTime(30);
  expect(answers).toHaveLength(2);
  answers[1]?.();
  await settle();
  expect(input.arrived(second)).toBe(true);
  // An earlier question answered later takes nothing back.
  answers[0]?.();
  await settle();
  expect(input.arrived(second)).toBe(true);
});

test("the question goes out behind the key's echo: keys pressed together share it", () => {
  const { terminal, answers } = session({ everyKey: true });
  const { held } = terminal();
  held.send("a");
  held.send("b");
  expect(answers).toHaveLength(0);
  jest.advanceTimersByTime(10);
  expect(answers).toHaveLength(1);
});

for (const [what, pieces, stallMs, perPieceMs, says] of [
  ["one letter, and the line stands still for 30 s", 1, 30_000, 10, ["late"]],
  ["60 KB, and the line stands still for 12 s", 4, 12_000, 10, ["late"]],
  ["60 KB, and the line stands still for 8 s", 4, 8_000, 10, []],
  ["250 KB on a sound line of 5 KB/s", 16, 0, 3_300, []],
  ["4 MB on a sound line of 2 Mbit/s", 245, 0, 66, []],
] as const)
  test(`an Enter behind a paste is late when nothing of it moves for 10 s, not when it takes long: ${what}`, async () => {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("x".repeat(pieces * PIECE), "paste");
    held.send("\r");
    jest.advanceTimersByTime(stallMs);
    // The answers between the pieces, and the one behind the Enter.
    for (let nth = 0; nth < pieces; nth += 1) {
      jest.advanceTimersByTime(perPieceMs);
      answers[nth]?.();
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other
      await settle();
    }
    expect([answers.length, notices]).toEqual([pieces, [...says]]);
  });

/** The page's document, as far as a hidden tab goes. */
function pageThat(): { readonly turns: (state: "hidden" | "visible") => void; readonly end: () => void } {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Reflect.set(globalThis, "document", page);
  return {
    turns: (state) => {
      page.visibilityState = state;
      page.dispatchEvent(new Event("visibilitychange"));
    },
    end: () => void Reflect.deleteProperty(globalThis, "document"),
  };
}

/** A browser that holds timers back: each runs `byMs` later than asked, or never. */
function timersHeld(byMs: number): { readonly end: () => void } {
  const setTimer = globalThis.setTimeout;
  const late = (run: () => void, ms = 0) => setTimer(run, ms + byMs);
  const spy = spyOn(globalThis, "setTimeout").mockImplementation(late as typeof setTimeout);
  return { end: () => spy.mockRestore() };
}
/** Time that passes with nothing of the page running: a busy main thread, or a computer that sleeps. */
const standsStill = (ms: number): void => void jest.setSystemTime(Date.now() + ms);

test("time inside the page is no key's delay: timers held back for 15 s, on a sound line", async () => {
  const timers = timersHeld(15_000);
  try {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("ls");
    jest.advanceTimersByTime(15_100);
    expect(answers).toHaveLength(1);
    jest.advanceTimersByTime(100);
    answers[0]?.();
    await settle();
    expect(notices).toEqual([]);
  } finally {
    timers.end();
  }
});

for (const [what, ms] of [
  ["a busy main thread", 15_000],
  ["a computer that slept for an hour", 3_600_000],
] as const)
  test(`time inside the page is no key's delay: ${what}, with the question out`, async () => {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("l");
    jest.advanceTimersByTime(20);
    held.send("s");
    standsStill(ms);
    answers[0]?.();
    await settle();
    jest.advanceTimersByTime(1_100);
    answers[1]?.();
    await settle();
    expect([answers.length, notices]).toEqual([2, []]);
  });

test("time inside the page is no key's delay: timers that stop altogether", async () => {
  const { terminal, answers } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(20);
  const timers = timersHeld(10 * 3_600_000);
  try {
    jest.advanceTimersByTime(60_000);
    answers[0]?.();
    await settle();
    held.send("s");
    jest.advanceTimersByTime(60_000);
    held.send("\r");
    answers[1]?.();
    await settle();
    expect([answers.length, notices]).toEqual([2, []]);
  } finally {
    timers.end();
  }
});

test("a line that is silent for 30 s is still told, also when the page stood still for a part of it", async () => {
  for (const still of [0, 10_000]) {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("ls");
    jest.advanceTimersByTime(20);
    standsStill(still);
    jest.advanceTimersByTime(30_000 - still);
    answers[0]?.();
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await settle();
    expect([still, notices]).toEqual([still, ["late"]]);
  }
});

test("a key is called late from 9 s of silence on: its wait in the page is not in what the line's clock says", async () => {
  const told: [number, readonly string[]][] = [];
  for (const silentMs of [8_500, 9_100, 10_100]) {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("l");
    jest.advanceTimersByTime(20 + silentMs);
    answers[0]?.();
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await settle();
    told.push([silentMs, notices]);
  }
  expect(told).toEqual([
    [8_500, []],
    [9_100, ["late"]],
    [10_100, ["late"]],
  ]);
});

test("a key that waits behind a silent question is late, though its own is answered at once", async () => {
  const { terminal, answers } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(8);
  held.send("s");
  jest.advanceTimersByTime(30_000);
  answers[0]?.();
  await settle();
  expect(notices).toEqual(["late"]);
  jest.advanceTimersByTime(1_000);
  answers[1]?.();
  await settle();
  // Both stood in the same silence: it is said once.
  expect(notices).toEqual(["late"]);
});

test("a visible page whose timers are held back asks with the next key: a line's Enter has its answer", async () => {
  const setTimer = globalThis.setTimeout;
  const spy = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) =>
    setTimer(run, 60_000)) as typeof setTimeout);
  try {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("l");
    jest.advanceTimersByTime(100);
    held.send("s");
    expect(answers).toHaveLength(1);
    answers[0]?.();
    await settle();
    jest.advanceTimersByTime(500);
    held.send(" ");
    expect(answers).toHaveLength(1);
    jest.advanceTimersByTime(600);
    held.send("\r");
    expect(answers).toHaveLength(2);
    answers[1]?.();
    await settle();
    held.ended();
    expect([held.held, notices]).toEqual([false, []]);
  } finally {
    spy.mockRestore();
  }
});

test("the host has a key as the session is carried on: late if the line had kept it before it was lost, however long that was", async () => {
  for (const [silentMs, awayMs, says] of [
    [45_000, 1_000, ["late"]],
    [5_000, 60_000, []],
  ] as const) {
    const { input, terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("ls\r");
    jest.advanceTimersByTime(silentMs);
    input.lineLost();
    jest.advanceTimersByTime(awayMs);
    expect(input.endsAt(1)).toBeNull();
    answers[0]?.();
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await settle();
    expect([silentMs, notices]).toEqual([silentMs, [...says]]);
  }
});

for (const [what, stallMs, says] of [
  ["came at once, the paste behind it takes a minute: nothing", 0, []],
  ["was on the line as it stood still for 20 s: told", 20_000, ["late"]],
] as const)
  test(`a key in front of a large paste ${what}`, async () => {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("\r");
    held.send("x".repeat(16 * PIECE), "paste");
    jest.advanceTimersByTime(stallMs);
    for (const answer of answers) {
      jest.advanceTimersByTime(4_000);
      answer();
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other
      await settle();
    }
    expect([answers.length, notices]).toEqual([16, [...says]]);
  });

for (const heldMs of [12_000, 10 * 3_600_000])
  test(`a line that is silent for 30 s with the question out is told though the timers are held back by ${heldMs / 1000} s: the page draws`, async () => {
    const setTimer = globalThis.setTimeout;
    Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
    const { input, terminal, answers } = session();
    const { held, notices } = terminal();
    const timers = timersHeld(heldMs);
    try {
      held.send("ls");
      jest.advanceTimersByTime(20);
      input.heard();
      expect(answers).toHaveLength(1);
      jest.advanceTimersByTime(30_000);
      answers[0]?.();
      await settle();
      expect(notices).toEqual(["late"]);
    } finally {
      timers.end();
      Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    }
  });

for (const sinceMs of [50, 300, 900, 1_100])
  test(`a silence that begins ${sinceMs} ms after an answer is told though the timers are held back: a frame asks`, async () => {
    const setTimer = globalThis.setTimeout;
    Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
    const timers = timersHeld(15_000);
    try {
      const { input, terminal, answers } = session();
      const { held, notices } = terminal();
      held.send("l");
      jest.advanceTimersByTime(20);
      input.heard();
      answers[0]?.();
      await settle();
      jest.advanceTimersByTime(sinceMs);
      held.send("s");
      held.send("\r");
      jest.advanceTimersByTime(12_000);
      expect(answers).toHaveLength(2);
      answers[1]?.();
      await settle();
      expect(notices).toEqual(["late"]);
    } finally {
      timers.end();
      Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    }
  });

test("anything from the core sends an overdue question: a last key has its answer though the timers stand still", async () => {
  const timers = timersHeld(10 * 3_600_000);
  try {
    const { input, terminal, answers } = session();
    const { held } = terminal();
    held.send("\r");
    jest.advanceTimersByTime(3);
    // Too early: the answer would get in front of the echo.
    input.heard();
    expect(answers).toHaveLength(0);
    jest.advanceTimersByTime(20);
    input.heard();
    input.heard();
    expect(answers).toHaveLength(1);
    answers[0]?.();
    await settle();
    held.ended();
    expect(held.held).toBe(false);
  } finally {
    timers.end();
  }
});

test("a line that is carried on and then silent is told, for a key typed since and for one that was sent again", async () => {
  for (const received of [1, 0]) {
    const { input, terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("l");
    jest.advanceTimersByTime(1_000);
    input.lineLost();
    jest.advanceTimersByTime(3_000);
    expect(input.endsAt(received)).toBeNull();
    input.lineBack();
    if (received === 1) held.send("s");
    jest.advanceTimersByTime(12_000);
    answers[0]?.();
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await settle();
    jest.advanceTimersByTime(1_100);
    answers[1]?.();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await settle();
    expect([received, notices]).toEqual([received, ["late"]]);
  }
});

test("a page that is hidden asks at once, however far back its timers are held: the last keys have their answer", async () => {
  const page = pageThat();
  try {
    const { terminal, answers } = session();
    const { held } = terminal();
    held.send("l");
    page.turns("hidden");
    expect(answers).toHaveLength(1);
    held.send("s");
    answers[0]?.();
    await settle();
    // No second has passed: the key behind the first question is asked for with its answer.
    expect(answers).toHaveLength(2);
    answers[1]?.();
    await settle();
    held.send("\r");
    expect(answers).toHaveLength(3);
    held.ended();
    expect(held.held).toBe(true);
  } finally {
    page.end();
  }
});

test("a connection that ends is asked about the last input only: an answer behind it settles it, a paste as well as a key", async () => {
  for (const kind of ["key", "paste"] as const) {
    const { terminal, answers } = session();
    const quiet = terminal();
    const { held, notices } = terminal();
    held.send("a", kind);
    jest.advanceTimersByTime(20);
    answers[0]?.();
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await settle();
    held.ended();
    expect([kind, notices, held.held]).toEqual([kind, [], false]);
    held.send("b", kind);
    // A click and a program's answer are nobody's typing.
    held.send("click", "pointer");
    held.ended();
    quiet.held.ended();
    expect([kind, notices, held.held, quiet.notices]).toEqual([kind, ["unconfirmed"], true, []]);
    // Told once: the next connection's end says nothing about it.
    held.typeOn();
    held.ended();
    expect(notices).toHaveLength(1);
  }
});

test("a session that ended at an old key has told every terminal: its end says nothing more", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("x");
  jest.advanceTimersByTime(KEY_LATE_MS);
  input.endsAt(0);
  held.ended();
  expect(notices).toEqual(["expired"]);
});

test("a program lost behind a carried-on session: what was written before the break and is unanswered is in doubt", async () => {
  const { input, terminal, answers } = session();
  const { held, notices } = terminal();
  // Without a break the end is the program's own, as after a command that ended it.
  held.send("kill -9 $$\r");
  held.programLost();
  expect([notices, held.held]).toEqual([[], false]);
  jest.advanceTimersByTime(20);
  answers[0]?.();
  await settle();
  input.endsAt(1);
  held.programLost();
  expect(notices).toEqual([]);

  jest.advanceTimersByTime(1_000);
  held.send("echo old\r");
  jest.advanceTimersByTime(2_000);
  expect(input.endsAt(1)).toBeNull();
  held.programLost();
  expect([notices, held.held]).toEqual([["unconfirmed"], true]);
});

test("what is in doubt lies before what was not sent: with both, the person is told that it may not have arrived", () => {
  const { terminal } = session();
  const { held } = terminal("t-both");
  held.send("a paste that is still going out", "paste");
  const away = terminal("t-both", false);
  away.held.send("ls\r");
  jest.advanceTimersByTime(KEY_LATE_MS);
  expect(typingStates.of("t-both")?.hold).toMatchObject({ why: "not sent", what: "typing" });
  held.ended();
  expect(typingStates.of("t-both")?.hold).toMatchObject({ why: "unknown", longer: true });
  typingStates.keepOf(new Set());
});

test("input behind an upload that never finished may not have arrived; what was answered before it has", async () => {
  const { terminal, answers, upload } = session();
  const first = terminal();
  first.held.send("a");
  jest.advanceTimersByTime(20);
  answers[0]?.();
  await settle();
  upload(true);
  const second = terminal();
  second.held.send("b");
  jest.advanceTimersByTime(5_000);
  first.held.ended();
  second.held.ended();
  expect([first.notices, second.notices]).toEqual([[], ["unconfirmed"]]);
});

test("a key was told as not sent as the session ended: another try that finds it there does not call it late as well", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(12_000);
  input.lineLost();
  expect(input.endsAt(0)).toBe(0);
  const told = [...notices];
  input.endsAt(1);
  expect([told.length, notices]).toEqual([1, told]);
});
