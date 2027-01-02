import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection, TerminalStream } from "@doriface/client";
import { UnprovenLinks } from "../connection/wake.ts";
import { type Dropped, HeldInput, HOLD_MS, type InputSink, streamSink } from "./held-input.ts";
import { answering, answersHeard, endLines, sessionLink } from "./session-link.test-support.ts";
import { MachineLines } from "./machine-lines.ts";
import type { TerminalInput } from "./terminal-view-props.ts";
import { typingOf, typingStates } from "./typing-state.ts";

afterAll(endLines);

// #5286: after a key that was not sent, or that may not have arrived, nothing the person types, pastes or clicks into that
// terminal is sent or kept until they say "Type on": the rest of a line must never run without its beginning.

beforeEach(() => {
  jest.useFakeTimers();
  // Its own for each test: what one asked last would wait for a timer that went with that test.
  link = sessionLink(answering);
});
afterEach(() => jest.useRealTimers());

let link: HcConnection;
let terminals = 0;
afterEach(() => typingStates.keepOf(new Set()));

function terminal(address = `t${(terminals += 1)}`) {
  const took: TerminalInput[] = [];
  const open: InputSink = { write: (data) => (took.push(data), true) };
  let sink: InputSink | null = open;
  const links = new UnprovenLinks();
  const dropped: Dropped[] = [];
  const held = new HeldInput(
    links,
    () => link,
    () => sink,
    {
      lines: new MachineLines(),
      machine: () => undefined,
      dropped: (why) => dropped.push(why),
      typing: typingOf(() => address),
    },
  );
  held.watch();
  const type = (text: string): void => {
    for (const key of text) held.send(key);
  };
  return {
    held,
    took,
    dropped,
    type,
    away: () => links.start(link),
    back: () => links.settle(link, true),
    lost: () => {
      sink = null;
    },
    reopened: () => {
      sink = open;
      held.flush();
    },
  };
}

/** A key waited too long, the line is back, and the person has not answered yet. */
function stopped(before = "") {
  const it = terminal();
  it.type(before);
  return stop(it);
}

function stop(it: ReturnType<typeof terminal>) {
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  it.back();
  it.took.length = 0;
  return it;
}

test("the rest of a line typed after three seconds of thinking does not run", () => {
  const { took, type } = stopped("printf %s ");
  jest.advanceTimersByTime(3_000);
  type("old\r");
  expect(took).toEqual([]);
});

for (const [name, input] of [
  ["Enter", "\r"],
  ["Space", " "],
  ["y", "y"],
  ["Escape", "\u001b"],
] as const)
  test(`${name} does not answer for the person, however long after`, () => {
    const { took, type, held } = stopped();
    for (let at = 0; at < 5; at += 1) {
      jest.advanceTimersByTime(60_000);
      held.send(input);
    }
    type("ls\r");
    expect([took, held.pending]).toEqual([[], []]);
  });

test("a paste and a click while input is held are neither sent nor kept", () => {
  const { took, held } = stopped();
  held.send("a paste", "paste");
  held.send("\u001b[<0;3;4M", "pointer");
  expect([took, held.pending]).toEqual([[], []]);
  held.typeOn();
  expect(took).toEqual([]);
});

test("the terminal's own answers to a program go on", () => {
  const { took, held } = stopped();
  held.send("\u001b[?62c", "answer");
  expect(took).toEqual(["\u001b[?62c"]);
});

test("after Type on, what is typed anew goes, and nothing from before", () => {
  const { took, type, held } = stopped();
  type("old\r");
  held.typeOn();
  type("ls\r");
  expect(took.join("")).toBe("ls\r");
});

test("Type on while the line is still away: new input has its own time, and is told again when that runs out", () => {
  const it = terminal();
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  it.held.typeOn();
  it.type("ls");
  jest.advanceTimersByTime(HOLD_MS - 1);
  expect(it.dropped).toEqual(["expired"]);
  jest.advanceTimersByTime(1);
  expect(it.dropped).toEqual(["expired", "expired"]);
  it.back();
  it.type("\r");
  expect(it.took).toEqual([]);
});

test("a reconnect does not answer for the person", () => {
  const it = stopped();
  it.lost();
  it.type("a");
  it.reopened();
  it.type("b");
  expect(it.took).toEqual([]);
});

test("a new stream does not answer for the person: the rest of the line waits for Type on, however late it comes", () => {
  const it = stopped("printf %s ");
  it.lost();
  const fresh: string[] = [];
  const stream = {
    write: (data: TerminalInput) => (fresh.push(String(data)), true),
    writeAutomatic: (data: TerminalInput) => (fresh.push(String(data)), true),
  } as unknown as TerminalStream;
  it.type("o");
  jest.advanceTimersByTime(5_000);
  it.held.drainTo(streamSink(stream));
  it.reopened();
  jest.advanceTimersByTime(5_000);
  it.type("ld\r");
  expect([fresh, it.took]).toEqual([[], []]);
  it.held.typeOn();
  it.type("ls\r");
  expect([fresh, it.took.join("")]).toEqual([[], "ls\r"]);
});

test("a key that may not have arrived holds what follows in the same way", () => {
  const it = terminal();
  it.type("cd build");
  it.held.unconfirmed();
  it.took.length = 0;
  jest.advanceTimersByTime(5_000);
  it.type("printf %s x\r");
  expect([it.took, it.dropped]).toEqual([[], ["unconfirmed"]]);
  it.held.typeOn();
  it.type("ls");
  expect(it.took.join("")).toBe("ls");
});

for (const [name, before, begun] of [
  ["nothing before", "", false],
  ["half a line", "git pu", true],
  ["a whole line", "git pull\r", false],
  ["half a line behind a whole one", "ls\rgit pu", true],
] as const)
  test(`whether the beginning of the line had gone out: ${name}`, () => {
    expect(stopped(before).held.lineBegun).toBe(begun);
  });

test("the other terminals of the page are not held", () => {
  const [one, other] = [stopped(), terminal()];
  one.type("a");
  other.type("ls\r");
  expect([one.took, other.took.join("")]).toEqual([[], "ls\r"]);
});

test("a terminal left and opened again is still held, and knows that a line was begun", () => {
  const it = terminal("t-left");
  it.type("printf %s ");
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  const again = terminal("t-left");
  again.type("old\r");
  expect([again.took, again.held.held, again.held.lineBegun]).toEqual([[], true, true]);
  again.held.typeOn();
  again.type("ls");
  expect(again.took.join("")).toBe("ls");
});

/** Ctrl+C as the terminal, the kitty protocol and xterm's modifyOtherKeys write it. */
const INTERRUPTS = [
  "\u0003",
  "\u001b[99;5u",
  "\u001b[99;5:1u",
  "\u001b[99;69u",
  "\u001b[27;5;99~",
  new Uint8Array([3]),
];
for (const key of INTERRUPTS)
  test(`Ctrl+C (${JSON.stringify(key)}) is sent while input is held, and does not open it`, () => {
    const { took, type, held } = stopped("printf %s ");
    expect(held.lineBegun).toBe(true);
    held.send(key);
    type("old\r");
    expect(took).toEqual([key]);
    expect([held.held, held.lineBegun]).toEqual([true, false]);
  });

test("Ctrl+C pressed while the connection is away is not kept for a held terminal", () => {
  const it = terminal();
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  it.held.send("\u0003");
  it.back();
  expect([it.took, it.held.held]).toEqual([[], true]);
});

test("a command and the Ctrl+C that cancels it, typed while nothing is held yet, stay in order", async () => {
  const it = terminal();
  it.away();
  it.type("make\r\u0003");
  jest.advanceTimersByTime(3_000);
  it.back();
  await answersHeard();
  expect(it.took.join("")).toBe("make\r\u0003");
});

test("Send Ctrl+C, then type on: Ctrl+C goes first, then what is typed", async () => {
  const it = terminal();
  it.type("printf %s ");
  // Unanswered for the 10 s that follow, these letters would be on a line that stood still.
  await answersHeard();
  const { took, type, held } = stop(it);
  held.interruptAndTypeOn();
  type("ls\r");
  await answersHeard();
  expect(took.join("")).toBe("\u0003ls\r");
});

const holdOf = (address: string) => typingStates.of(address)?.hold;

test("why input is held: not sent, too much, or not known; the first reason stands", () => {
  const late = terminal("t-late");
  late.away();
  late.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  expect(holdOf("t-late")?.why).toBe("not sent");
  const much = terminal("t-much");
  much.away();
  much.type("x");
  much.held.send("y".repeat(5_000));
  expect(holdOf("t-much")?.why).toBe("too much");
  const doubt = terminal("t-doubt");
  doubt.type("x");
  doubt.held.unconfirmed();
  expect(holdOf("t-doubt")?.why).toBe("unknown");
});

for (const [name, away, longer] of [
  ["a short one", 3_000, false],
  ["a long one", 12_000, true],
] as const)
  test(`whether the break behind a key in doubt was longer than 10 s: ${name}`, () => {
    const it = terminal("t-break");
    it.type("x");
    it.lost();
    it.held.unconfirmed();
    expect(holdOf("t-break")?.longer).toBe(false);
    jest.advanceTimersByTime(away);
    it.reopened();
    expect(holdOf("t-break")?.longer).toBe(longer);
    jest.advanceTimersByTime(60_000);
    expect(holdOf("t-break")?.longer).toBe(longer);
  });

test("each key that is not sent moves the sign, the same for every key; a mouse report does not", () => {
  const it = terminal("t-sign");
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  const beats = [holdOf("t-sign")?.beat];
  for (const [input, kind] of [
    ["a", "key"],
    ["\r", "key"],
    ["pasted", "paste"],
    ["\u001b[<0;3;4M", "pointer"],
  ] as const) {
    it.held.send(input, kind);
    beats.push(holdOf("t-sign")?.beat);
  }
  expect(beats).toEqual([false, true, false, true, true]);
});

test("a command and its Ctrl+C typed into a break of more than 10 s: neither goes, and it is told once", () => {
  const it = terminal();
  it.away();
  it.type("make\r\u0003");
  jest.advanceTimersByTime(12_000);
  it.back();
  expect([it.took, it.dropped]).toEqual([[], ["expired"]]);
});

test("Send Ctrl+C, then type on does nothing while the connection is away: the line behind it would go out with it", () => {
  const it = terminal();
  it.type("printf %s ");
  it.away();
  it.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  it.took.length = 0;
  it.held.interruptAndTypeOn();
  it.type("ls\r");
  it.back();
  expect([it.took, it.held.held]).toEqual([[], true]);
});

test("what was not sent first is named: a paste as a paste, a key as typing", () => {
  const pasted = terminal("t-pasted");
  pasted.lost();
  pasted.held.send("cd build && ", "paste");
  jest.advanceTimersByTime(HOLD_MS + 1);
  pasted.type("ls\r");
  const typed = terminal("t-typed");
  typed.away();
  typed.type("x");
  jest.advanceTimersByTime(HOLD_MS);
  expect([holdOf("t-pasted")?.what, holdOf("t-typed")?.what, pasted.took]).toEqual(["paste", "typing", []]);
});

test("a program that restarted while something waited: held for the new one, which has no half-typed line", () => {
  const it = terminal("t-restarted");
  it.type("echo ");
  it.lost();
  it.type("a");
  // The view goes away first, and the core says what became of the program a moment later.
  it.held.lost(it.held.pending.splice(0), "left");
  expect([holdOf("t-restarted")?.why, it.held.lineBegun]).toEqual(["left", true]);
  it.held.lost([], "restarted");
  expect([holdOf("t-restarted")?.why, it.held.lineBegun]).toEqual(["restarted", false]);
  // The answer can come after the person has typed on: the half line they have begun by then is the new program's.
  it.held.typeOn();
  it.reopened();
  it.type("ls");
  it.held.lost([], "restarted");
  expect([it.held.held, it.held.lineBegun]).toEqual([false, true]);
});

test("the Ctrl+C itself gets too old behind which something was not sent: neither went, and that is what is told", () => {
  const it = terminal("t-both-late");
  it.type("printf %s ");
  it.away();
  it.type("\u0003");
  it.type("l");
  expect(holdOf("t-both-late")?.why).toBe("behind signal");
  jest.advanceTimersByTime(HOLD_MS);
  it.back();
  expect(it.took.join("")).toBe("printf %s ");
  expect([holdOf("t-both-late")?.why, holdOf("t-both-late")?.longer, it.held.lineBegun]).toEqual([
    "not sent",
    true,
    true,
  ]);
});
