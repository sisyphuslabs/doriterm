import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { HeldInput, type InputSink } from "../terminal/held-input.ts";
import { MachineLines } from "../terminal/machine-lines.ts";
import { typingOf, typingStates } from "../terminal/typing-state.ts";
import { KEY_LATE_MS, SessionInput, sessionInput } from "./session-input.ts";
import { UnprovenLinks } from "./wake.ts";

// #5286, a line that went silent: what is typed into it is sealed in the session's records and would be sent again when
// the session is carried on. The host says which records it has; from there on nothing too old may go.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** A session that numbers its records, with terminals that write into it; `other` is what else goes out on it. */
function session(options: { readonly everyKey?: boolean } = {}) {
  let sent = 0;
  const connection = {} as HcConnection;
  const answers: (() => void)[] = [];
  let uploading = false;
  const input = new SessionInput(
    () => sent,
    () => new Promise((answer) => answers.push(() => answer(undefined))),
    () => uploading,
    options.everyKey,
  );
  sessionInput.set(connection, input);
  const open: InputSink = { write: () => ((sent += 1), true) };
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

test("a key the host has is not told as not sent, however old it is", () => {
  const { input, terminal, other } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(5 * KEY_LATE_MS);
  other();
  expect([input.endsAt(1), notices]).toEqual([null, []]);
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
  held.send("a large paste".repeat(20_000), "paste");
  held.send("\r");
  jest.advanceTimersByTime(5_000);
  held.send("typed on");
  jest.advanceTimersByTime(11_000);
  answers[0]?.();
  await settle();
  jest.advanceTimersByTime(1_000);
  answers[1]?.();
  await settle();
  jest.advanceTimersByTime(1_000);
  upload(true);
  held.send("x");
  upload(false);
  jest.advanceTimersByTime(16_000);
  answers[2]?.();
  await settle();
  expect(notices).toEqual([]);
  // Both are through now: a key that comes late after them is told again.
  jest.advanceTimersByTime(1_000);
  held.send("y");
  jest.advanceTimersByTime(16_000);
  answers[3]?.();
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

for (const [paste, bytes, answeredAfter, says] of [
  ["one letter", 1, 30_000, ["late"]],
  ["250 KB on a sound line of 5 KB/s", 250_000, 50_000, []],
  ["4 MB on a sound line of 2 Mbit/s", 4_000_000, 45_000, []],
] as const)
  test(`a key whose question goes out behind a paste of ${paste} is given the time that paste takes, and no more`, async () => {
    const { terminal, answers } = session();
    const { held, notices } = terminal();
    held.send("ls");
    jest.advanceTimersByTime(20);
    held.send("\r");
    held.send("x".repeat(bytes), "paste");
    answers[0]?.();
    await settle();
    jest.advanceTimersByTime(1_000);
    await settle();
    expect(answers).toHaveLength(2);
    jest.advanceTimersByTime(answeredAfter);
    answers[1]?.();
    await settle();
    expect(notices).toEqual([...says]);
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
