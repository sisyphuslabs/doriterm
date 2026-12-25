import { afterEach, beforeEach, expect, jest, setSystemTime, spyOn, test } from "bun:test";
import type { HcConnection, StreamClose } from "@doriface/client";
import { HcRpcError, HEADER_BYTES, INPUT_PIECE_BYTES, readInputMark } from "@doriface/protocol";
import { HostClocks } from "../connection/host-clock.ts";
import { momentNow } from "../connection/moment.ts";
import { SessionInput, sessionInput } from "../connection/session-input.ts";
import { UnprovenLinks } from "../connection/wake.ts";
import { HeldInput, type InputSink, streamSink } from "./held-input.ts";
import { MachineLines } from "./machine-lines.ts";
import { MarkedInput } from "./marked-input.ts";

// Input marked for the host its terminal runs behind (contract v1.15), for a terminal on this machine and on another.
beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  setSystemTime();
  jest.useRealTimers();
});

const NEAR = "00d1f2a3b4c5d6e7";
const FAR = "11d1f2a3b4c5d6e7";
const S = 1_000;
const text = new TextDecoder();
const settled = (turns = 6): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => settled(turns - 1));

/** What one stream was given: the text, with the core its mark names. */
function fakeStream(channel: number, took: string[]) {
  const listeners: ((bytes: Uint8Array) => void)[] = [];
  return {
    channel,
    write: (data: string | Uint8Array, between?: () => void) => {
      for (let piece = 1; piece * INPUT_PIECE_BYTES < data.length; piece += 1) between?.();
      took.push(`${channel} unmarked ${String(data)}`);
      return true;
    },
    writeAutomatic: (data: string | Uint8Array) => (took.push(`${channel} automatic ${String(data)}`), true),
    writeMarked: (mark: Uint8Array, piece: Uint8Array) => {
      took.push(`${channel} ${readInputMark(mark.subarray(HEADER_BYTES))?.core ?? "?"} ${text.decode(piece)}`);
      return true;
    },
    onData: (listener: (bytes: Uint8Array) => void) => (listeners.push(listener), () => undefined),
    prints: (output = "x") => {
      for (const listener of listeners) listener(new TextEncoder().encode(output));
    },
  };
}

interface Question {
  /** Of the clock, or behind an input. */
  readonly clock: boolean;
  readonly on: string | undefined;
  readonly answer: PromiseWithResolvers<{ value: unknown }>;
}

function rig(machine: string | undefined) {
  const questions: Question[] = [];
  const clocks = new HostClocks();
  const put = (clock: boolean, on: string | undefined): Promise<{ value: unknown }> => {
    const answer = Promise.withResolvers<{ value: unknown }>();
    questions.push({ clock, on, answer });
    return answer.promise;
  };
  const connection = {
    uploading: false,
    onClose: () => () => undefined,
    call: (_: string, { on }: { readonly on?: string }) => put(true, on),
  } as unknown as HcConnection;
  sessionInput.set(
    connection,
    new SessionInput(
      () => 0,
      (_, on) => put(false, on),
      () => false,
      false,
      (on) => ({
        movesAgain: (long) => clocks.movesAgain(connection, on, long),
        stoodFor: (since) => clocks.stoodFor(connection, on, since),
      }),
    ),
  );
  const took: string[] = [];
  const cameLate: string[] = [];
  const first = fakeStream(1, took);
  let stream: ReturnType<typeof fakeStream> | null = first;
  const lines = new MachineLines();
  const marks = new MarkedInput(
    clocks,
    () => connection,
    () => machine,
    () => stream,
  );
  const sinkOf = (to: ReturnType<typeof fakeStream>): InputSink =>
    streamSink(to, (data, typed, between) => marks.write(to, data, typed, between));
  const renewed: number[] = [];
  const ended = (close: Pick<StreamClose, "by" | "reason" | "from">): void => {
    const was = stream;
    stream = null;
    if (was === null) return;
    const refused = marks.refused(was, { exit_code: null, signal: null, finished_ms: null, ...close });
    if (close.reason === "left") return;
    if (refused !== undefined) held.refused(refused, "not sent");
    else if (close.by === "viewer" && marks.machine !== undefined) held.ended();
  };
  const renewViewer = (): void => {
    renewed.push(performance.now());
    ended({ by: "viewer", reason: "detached" });
  };
  const held = new HeldInput(
    new UnprovenLinks(),
    () => connection,
    () => (stream === null ? null : sinkOf(stream)),
    {
      lines,
      machine: () => machine,
      dropped: () => undefined,
      renewViewer,
      marks,
      cameLate: () => cameLate.push("late"),
    },
  );
  const events = {
    go: () => held.retry(),
    doubt: () => held.ended(),
    renew: renewViewer,
    unanswered: () => held.unanswered,
  };
  held.watch();
  const leave = marks.watch(events);
  marks.opened(first, events);
  const opened = (): void => {
    stream = fakeStream((took.length + 1) * 10, took);
    marks.opened(stream, events);
    held.drainTo(sinkOf(stream));
  };
  /** Answers every question that is out; a clock's with `near` or `far`, which left out leaves the machine's alone. */
  const answer = async (near: unknown, far?: unknown): Promise<void> => {
    for (const question of questions.splice(0)) {
      const value = question.on === undefined ? near : far;
      if (value === undefined) questions.push(question);
      else question.answer.resolve({ value });
    }
    await settled();
  };
  /** Answers the machine's oldest question alone: a line that is slow and moves. */
  const answerOldest = async (): Promise<void> => {
    const at = questions.findIndex(({ clock, on }) => !clock && on === machine);
    if (at !== -1) questions.splice(at, 1)[0]?.answer.resolve({ value: null });
    await settled();
  };
  const fail = async (): Promise<void> => {
    for (const { answer: question } of questions.splice(0)) question.reject(new Error("lost the line"));
    await settled();
  };
  const line = (state: string): void => {
    if (machine !== undefined) lines.heard(connection, [{ name: machine, state }]);
  };
  return {
    held,
    marks,
    took,
    questions,
    answer,
    answerOldest,
    fail,
    ended,
    opened,
    line,
    renewed,
    cameLate,
    leave,
    stream: () => stream,
  };
}
/** So many pieces of a paste, one every 3 s. */
async function slowly(it: ReturnType<typeof rig>, pieces: number): Promise<void> {
  if (pieces === 0) return;
  jest.advanceTimersByTime(3 * S);
  await it.answerOldest();
  return slowly(it, pieces - 1);
}

const near = { v: 1, core: NEAR, now: 5_000 };
const far = { v: 1, core: FAR, now: 90_000 };

test("the first keys wait for the host's clock and then go in order, marked for it; answers of the terminal do not wait", async () => {
  const it = rig(undefined);
  it.held.send("a");
  it.held.send("b");
  expect([it.took, it.held.ready()]).toEqual([[], false]);
  await it.answer(near);
  expect(it.took).toEqual([`1 ${NEAR} a`, `1 ${NEAR} b`]);

  const other = rig(undefined);
  other.held.send("\u001b[?1;2c", "answer");
  expect(other.took).toEqual(["1 automatic \u001b[?1;2c"]);
});

test("a host without a clock gets the input as before", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer(null);
  it.held.send("b");
  expect(it.took).toEqual(["1 unmarked a", "1 unmarked b"]);
});

test("a large paste waits for the clock alone, whatever its size", async () => {
  const it = rig(undefined);
  it.held.send("x".repeat(20_000), "paste");
  expect(it.held.held).toBe(false);
  await it.answer(near);
  expect(it.took).toHaveLength(2);
});

test("a terminal on another machine is marked for that one; for a machine without a host of ours, for this one", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  expect(it.took).toEqual([`1 ${FAR} a`]);

  const byHand = rig("c");
  byHand.held.send("a");
  await byHand.answer(near, null);
  await byHand.answer(near, null);
  expect(byHand.took).toEqual([`1 ${NEAR} a`]);
});

test("the last machine does not answer behind a key for 10 s: held at once, and the dead viewer is renewed when it does", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.answer(near, far);
  it.held.send("b");
  jest.advanceTimersByTime(10 * S);
  expect(it.held.held).toBe(false);
  jest.advanceTimersByTime(1 * S);
  expect([it.held.held, it.renewed]).toEqual([true, []]);
  it.held.typeOn();
  it.held.send("new");
  expect(it.took).toHaveLength(2);
  await it.answer(near, far);
  expect(it.renewed).toHaveLength(1);
  it.opened();
  await it.answer(near, far);
  expect(it.took.slice(2).map((each) => each.split(" ").at(-1))).toEqual(["new"]);
});

test("while the terminal prints, or a large paste is still on its way, no answer yet is no silence", async () => {
  const printing = rig("b");
  printing.held.send("a");
  await printing.answer(near, far);
  for (let second = 0; second < 30; second += 1) {
    jest.advanceTimersByTime(1 * S);
    printing.stream()?.prints();
  }
  expect(printing.held.held).toBe(false);

  const pasting = rig("b");
  pasting.held.send("x".repeat(160_000), "paste");
  await pasting.answer(near, far);
  // 160 KB at 5 KB a second: an answer from between the pieces every 3 s.
  await slowly(pasting, 9);
  expect(pasting.held.held).toBe(false);
  jest.advanceTimersByTime(11 * S);
  expect(pasting.held.held).toBe(true);
});

test("the machine's line breaks behind a key: held, and what waits never reaches the renewed stream", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  it.line("connecting");
  it.held.send("rest");
  expect(it.held.held).toBe(false);
  it.line("connected");
  expect(it.held.held).toBe(true);
  it.opened();
  await it.answer(near, far);
  expect(it.took).toEqual([`1 ${FAR} a`]);
});

test("the machine's line breaks with all input confirmed: nothing is held, and what waited goes to the renewed stream", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.answer(near, far);
  it.line("connecting");
  it.held.send("rest");
  it.line("connected");
  it.opened();
  await it.answer(near, far);
  expect([it.held.held, it.took.map((each) => each.split(" ").at(-1))]).toEqual([false, ["a", "rest"]]);
});

test("the question behind a key comes back unanswered, as when the machine is down: held", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.fail();
  expect(it.held.held).toBe(true);
});

test("a host refuses from some input on: held, told whether the line began, and nothing goes before Type on", async () => {
  const it = rig(undefined);
  it.held.send("l");
  await it.answer(near);
  it.held.send("s");
  it.held.send("\r");
  it.ended({ by: "core", reason: "late_input", from: 1 });
  expect([it.held.held, it.held.lineBegun]).toEqual([true, true]);
  it.held.send("x");
  it.opened();
  await it.answer(near);
  expect(it.took).toHaveLength(3);
  it.held.typeOn();
  it.held.send("y");
  await it.answer(near);
  expect(it.took.at(-1)).toEndWith(" y");
});

test("a paste cut in paste mode: its end mark is the first thing in the next stream, once", async () => {
  const it = rig(undefined);
  it.held.send(`\u001b[200~${"x".repeat(20_000)}\u001b[201~`, "paste");
  await it.answer(near);
  it.ended({ by: "core", reason: "late_input", from: 1 });
  it.opened();
  expect(it.took.at(-1)).toEndWith(" automatic \u001b[201~");
  const count = it.took.length;
  it.ended({ by: "connection", reason: "connection_closed" });
  it.opened();
  expect(it.took).toHaveLength(count);
});

test("a refusal that does not say from where on holds too, and an ordinary end is no refusal", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer(near);
  it.ended({ by: "core", reason: "behind_signal" });
  expect(it.held.held).toBe(true);

  const plain = rig(undefined);
  plain.held.send("a");
  await plain.answer(near);
  plain.ended({ by: "core", reason: "closed" });
  expect(plain.held.held).toBe(false);
});

test("a host that refused may have been started anew: its time is asked again; a line that was only away changes nothing", async () => {
  const away = rig("b");
  away.held.send("a");
  await away.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await away.answer(near, far);
  away.line("connecting");
  away.line("connected");
  away.held.send("b");
  expect(away.took).toHaveLength(2);

  const refused = rig(undefined);
  refused.held.send("a");
  await refused.answer(near);
  refused.ended({ by: "core", reason: "late_input", from: 0 });
  refused.held.typeOn();
  refused.opened();
  refused.held.send("b");
  expect(refused.took).toHaveLength(1);
  await refused.answer({ ...near, now: 10 });
  expect(refused.took).toHaveLength(2);
});

for (const machine of [undefined, "b"]) {
  test(`a paste of 16 KB goes in one piece, as without marks, for ${machine === undefined ? "this machine" : "another one"}`, async () => {
    const it = rig(machine);
    it.held.send("x".repeat(16 * 1024), "paste");
    await it.answer(near, far);
    expect(it.took).toHaveLength(1);
  });
}

for (const [what, clock] of [
  ["a host without a clock", null],
  ["a host that judges input, whose own clock may have stood still meanwhile", near],
] as const)
  for (const [seconds, told] of [
    [5, []],
    [9, []],
    [11, ["late"]],
  ] as const)
    test(`an answer behind a key takes ${seconds} s, on ${what}: ${told.length === 0 ? "not a word" : "it may have come late"}`, async () => {
      const it = rig(undefined);
      it.held.send("a");
      await it.answer(clock);
      jest.advanceTimersByTime(seconds * S);
      await it.answer(clock);
      await it.answer(clock);
      expect(it.cameLate).toEqual([...told]);
    });

for (const [order, answerFirst] of [
  ["the core's answer comes first", true],
  ["the refusal comes first", false],
] as const)
  for (const machine of [undefined, "b"])
    test(`a key is refused as too old, ${order}, on ${machine === undefined ? "this machine" : "another"}: "Not sent" stands alone`, async () => {
      const it = rig(machine);
      it.held.send("a");
      await it.answer(near, far);
      // Another machine's silence is told as a doubt before that.
      for (let second = 0; second < 12; second += 1) {
        jest.advanceTimersByTime(1 * S);
        it.stream()?.prints();
      }
      const refuse = (): void => it.ended({ by: "core", reason: "late_input", from: 0 });
      if (!answerFirst) refuse();
      await it.answer(near, far);
      if (answerFirst) {
        // Not a word yet that the refusal would have to take back.
        expect(it.cameLate).toEqual([]);
        refuse();
      }
      jest.advanceTimersByTime(1 * S);
      await it.answer(near, far);
      expect([it.cameLate, it.held.held]).toEqual([[], true]);
    });

test("what is typed on after a refusal is told again when it comes late", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer(near);
  it.ended({ by: "core", reason: "late_input", from: 0 });
  it.held.typeOn();
  it.opened();
  it.held.send("b");
  await it.answer(near);
  jest.advanceTimersByTime(12 * S);
  await it.answer(near);
  await it.answer(near);
  expect(it.cameLate).toEqual(["late"]);
});

test("a line stands still under several keys, and their answers come one by one: it is said once", async () => {
  for (const clock of [near, null]) {
    const it = rig(undefined);
    it.held.send("a");
    // oxlint-disable-next-line no-await-in-loop -- one host after the other
    await it.answer(clock);
    jest.advanceTimersByTime(20);
    it.held.send("b");
    it.held.send("c");
    jest.advanceTimersByTime(12 * S);
    const answers = async (left: number): Promise<void> => {
      if (left === 0) return;
      jest.advanceTimersByTime(1.1 * S);
      await it.answer(clock);
      return answers(left - 1);
    };
    // oxlint-disable-next-line no-await-in-loop -- as above
    await answers(6);
    expect(it.cameLate).toEqual(["late"]);
  }
});

test("the refusal comes after the person was told of the doubt and typed on: not held a second time, what they typed goes on", async () => {
  const it = rig("b");
  it.held.send(`\u001b[200~${"x".repeat(20_000)}\u001b[201~`, "paste");
  await it.answer(near, far);
  jest.advanceTimersByTime(25 * S);
  expect(it.held.held).toBe(true);
  it.held.typeOn();
  it.held.send("new");
  it.ended({ by: "core", reason: "late_input", from: 1 });
  expect([it.held.held, it.held.pending.length]).toEqual([false, 1]);
  it.opened();
  await it.answer(near, far);
  await it.answer(near, far);
  expect(it.took.slice(-2).map((each) => each.split(" ").slice(1).join(" "))).toEqual([
    "automatic \u001b[201~",
    `${FAR} new`,
  ]);
});

test("a question that failed: what is typed on into the same stream goes on counting, and its refusal holds", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.fail();
  it.held.typeOn();
  it.held.send("b");
  await it.answer(near, far);
  it.ended({ by: "core", reason: "late_input", from: 1 });
  expect(it.held.held).toBe(true);
});

const LOST = "\u0018\r\u001b[0m\u001b[2K[line to b lost; reconnecting...]";
/** As cores 0.1.21 and 0.1.22 write it. */
const LOST_BEFORE_23 = "\u0018\r\n[line to b lost; reconnecting...]\r\n";

for (const [core, lost] of [
  ["0.1.23", LOST],
  ["0.1.22", LOST_BEFORE_23],
] as const) {
  test(`the machine's line breaks and is redialed at once: machine.list never shows it, and the old keys are in doubt all the same (core ${core})`, async () => {
    const it = rig("b");
    it.held.send("a");
    await it.answer(near, far);
    jest.advanceTimersByTime(1 * S);
    await it.answer(near, far);
    it.held.send("b");
    it.stream()?.prints(lost);
    // The question behind b goes over the new line, and its answer says nothing of b.
    jest.advanceTimersByTime(1 * S);
    await it.answer(near, far);
    expect(it.held.held).toBe(true);
  });
}

for (const [core, lost] of [
  ["0.1.23", LOST],
  ["0.1.22", LOST_BEFORE_23],
] as const) {
  test(`the line breaks with all input confirmed: what is typed before the repaint waits for it, and then goes in order (core ${core})`, async () => {
    const it = rig("b");
    it.held.send("a");
    await it.answer(near, far);
    jest.advanceTimersByTime(1 * S);
    await it.answer(near, far);
    it.stream()?.prints(lost);
    it.held.send("b");
    it.held.send("c");
    expect([it.held.held, it.took.length]).toEqual([false, 1]);
    it.stream()?.prints("\u0018\u001b[!p");
    expect(it.took.map((each) => each.split(" ").at(-1))).toEqual(["a", "b", "c"]);
  });
}

test("on the page's own computer those words are a program's output like any other", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer(near);
  it.stream()?.prints(LOST);
  it.held.send("b");
  expect([it.held.held, it.took.length]).toEqual([false, 2]);
});

test("the core answers past a host that refuses a moment later: it is still known what of a paste arrived", async () => {
  const it = rig("b");
  it.held.send(`\u001b[200~${"x".repeat(20_000)}\u001b[201~`, "paste");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.answer(near, far);
  it.held.send("a");
  it.ended({ by: "core", reason: "behind_signal", from: 1 });
  it.opened();
  expect([it.held.held, it.took.at(-1)?.endsWith(" automatic \u001b[201~")]).toEqual([true, true]);
});

test("a paste whose host does not say its time for 10 s is not sent, and the person is told", async () => {
  const it = rig(undefined);
  it.held.send("text", "paste");
  jest.advanceTimersByTime(10 * S);
  expect([it.held.held, it.took]).toEqual([true, []]);
});

for (const [core, lost] of [
  ["0.1.23", LOST],
  ["0.1.22", LOST_BEFORE_23],
] as const) {
  test(`a program prints the core's own sentence: what is typed next is not lost, but goes once the machine answers (core ${core})`, async () => {
    const it = rig("b");
    it.held.send("a");
    await it.answer(near, far);
    jest.advanceTimersByTime(1 * S);
    await it.answer(near, far);
    it.stream()?.prints(lost);
    it.held.send("b");
    expect([it.held.held, it.took.length]).toEqual([false, 1]);
    await it.answer(near, far);
    expect(it.renewed).toHaveLength(1);
    it.opened();
    await it.answer(near, far);
    expect([it.held.held, it.took.at(-1)?.endsWith(" b")]).toEqual([false, true]);
  });
}

for (const [core, lost] of [
  ["0.1.23", LOST],
  ["0.1.22", LOST_BEFORE_23],
] as const) {
  test(`the sentence comes bundled with the repaint: the old key is in doubt, and what is typed on need not wait (core ${core})`, async () => {
    const it = rig("b");
    it.held.send("a");
    await it.answer(near, far);
    it.stream()?.prints(`$ ${lost}\u0018\u001b[!p$ `);
    expect(it.held.held).toBe(true);
    it.held.typeOn();
    it.held.send("b");
    expect(it.took.at(-1)).toEndWith(" b");
  });
}

test("a core that says it in other words: the question that fails with the line still tells the person", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  it.stream()?.prints(LOST.replace("lost", "down"));
  expect(it.held.held).toBe(false);
  await it.fail();
  expect(it.held.held).toBe(true);
});

for (const [what, how, told] of [
  ["the machine's line breaks before the answer", "breaks", true],
  ["the machine falls silent", "silent", true],
  ["the machine answers", "answers", false],
] as const) {
  test(`a view is left right behind a key, and ${what}: ${told ? "held when it is opened again" : "nothing is held"}`, async () => {
    const it = rig("b");
    it.held.send("a");
    await it.answer(near, far);
    it.leave();
    it.ended({ by: "connection", reason: "left" });
    // At once, not after the pace of the questions: what breaks from here on answers it with an error.
    expect(it.questions.map(({ clock, on }) => [clock, on])).toEqual([[false, "b"]]);
    if (how === "breaks") await it.fail();
    if (how === "silent") jest.advanceTimersByTime(11 * S);
    if (how === "answers") {
      await it.answer(near, far);
      jest.advanceTimersByTime(1 * S);
      await it.fail();
    }
    expect(it.held.held).toBe(told);
  });
}

test("a view that is left with everything answered asks nothing", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(1 * S);
  await it.answer(near, far);
  it.leave();
  expect(it.questions).toEqual([]);
});

test("a core that answers every question with an error: hours later the end of the connection leaves no doubt", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, null);
  await it.answer(near, null);
  jest.advanceTimersByTime(1 * S);
  for (const { answer } of it.questions.splice(0))
    answer.reject(new HcRpcError({ code: -32_601, message: "no such method", data: { kind: "unknown_method" } }));
  await settled();
  jest.advanceTimersByTime(300 * S);
  it.held.ended();
  expect(it.held.held).toBe(false);
});

test("a silent line breaks, and the core's sentence and its repaint come in one frame: what is typed on arrives", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(12 * S);
  expect(it.held.held).toBe(true);
  it.stream()?.prints(`${LOST_BEFORE_23}\u0018\u001b[!p$ `);
  await it.fail();
  it.held.typeOn();
  it.held.send("b");
  await it.answer(near, far);
  await it.answer(near, far);
  expect(it.took.at(-1)).toEndWith(" b");
});

test("a dead line whose questions fail one after the other: it is asked again while something waits, and only then", async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  jest.advanceTimersByTime(12 * S);
  await it.fail();
  it.held.typeOn();
  jest.advanceTimersByTime(60 * S);
  expect(it.questions).toHaveLength(0);
  it.held.send("b");
  expect(it.questions).toHaveLength(1);
  await it.fail();
  jest.advanceTimersByTime(1 * S);
  expect(it.questions).toHaveLength(1);
  await it.answer(near, far);
  it.opened();
  await it.answer(near, far);
  expect([it.held.held, it.took.at(-1)?.endsWith(" b")]).toEqual([false, true]);
});

/** mulberry32: the same steps for the same seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Whatever happened to the line, once it is well again a person who types on gets their key through. */
async function survives(seed: number): Promise<void> {
  const next = random(seed);
  const it = rig("b");
  // No released host has a clock yet, so that has to hold as well.
  const [ours, theirs] = seed % 2 === 0 ? [near, far] : [null, null];
  const steps: Record<string, () => unknown> = {
    key: () => it.held.send("k"),
    paste: () => it.held.send("p".repeat(6_000), "paste"),
    "sentence alone": () => it.stream()?.prints(next() < 0.5 ? LOST : LOST_BEFORE_23),
    "sentence and repaint": () => it.stream()?.prints(`${LOST_BEFORE_23}\u0018\u001b[!p$ `),
    output: () => it.stream()?.prints("$ "),
    answers: () => it.answer(ours, theirs),
    fails: () => it.fail(),
    "a second": () => jest.advanceTimersByTime(1 * S),
    "eleven seconds": () => jest.advanceTimersByTime(11 * S),
    away: () => it.line("connecting"),
    back: () => it.line("connected"),
    "type on": () => it.held.typeOn(),
    attached: () => it.stream() === null && it.opened(),
    refused: () => it.ended({ by: "core", reason: "late_input", from: Math.floor(next() * 3) }),
  };
  const names = Object.keys(steps);
  const done: string[] = [];
  const walk = async (left: number): Promise<void> => {
    if (left === 0) return;
    const name = names[Math.floor(next() * names.length)] ?? "key";
    done.push(name);
    await steps[name]?.();
    return walk(left - 1);
  };
  await walk(12);
  const heal = async (seconds: number): Promise<void> => {
    if (seconds === 0) return;
    if (it.stream() === null) it.opened();
    await it.answer(ours, theirs);
    jest.advanceTimersByTime(1 * S);
    return heal(seconds - 1);
  };
  it.line("connected");
  await heal(15);
  it.held.typeOn();
  it.held.send("LAST");
  await heal(5);
  expect([seed, done, it.held.held, it.took.at(-1)?.endsWith(" LAST")]).toEqual([seed, done, false, true]);
}

const COURSES = 400;
async function surviveFrom(seed: number): Promise<void> {
  if (seed === COURSES) return;
  await survives(seed);
  return surviveFrom(seed + 1);
}

test("no way a line can fail leaves a terminal that takes nothing: 400 random courses", () => surviveFrom(0));

test("a machine without a host of ours: both clocks are asked before anything is typed, so the first key does not wait", async () => {
  const it = rig("c");
  it.marks.ready();
  await it.answer(near, null);
  await it.answer(near, null);
  it.held.send("a");
  expect(it.took).toEqual([`1 ${NEAR} a`]);
});

test("a program that was started anew is owed no end of a paste that went to the old one", async () => {
  const it = rig(undefined);
  it.held.send(`\u001b[200~${"x".repeat(20_000)}\u001b[201~`, "paste");
  await it.answer(near);
  it.ended({ by: "core", reason: "late_input", from: 1 });
  it.held.lost([], "restarted");
  it.opened();
  expect(it.took.filter((each) => each.includes("automatic"))).toEqual([]);
});

test("hosts without a clock, as every one released so far: 10 s of silence are noticed all the same, and typing on works", async () => {
  const it = rig("b");
  it.marks.ready();
  await it.answer(null, null);
  await it.answer(null, null);
  it.held.send("a");
  expect(it.took).toEqual(["1 unmarked a"]);
  jest.advanceTimersByTime(9 * S);
  expect(it.held.held).toBe(false);
  jest.advanceTimersByTime(2 * S);
  expect(it.held.held).toBe(true);
  it.held.typeOn();
  it.held.send("b");
  await it.answer(null, null);
  it.opened();
  await it.answer(null, null);
  await it.answer(null, null);
  expect([it.held.held, it.took.at(-1)?.endsWith(" b")]).toEqual([false, true]);
});

test("a large paste to a host without a clock, over a line of 5 KB a second: no silence", async () => {
  const it = rig("b");
  it.marks.ready();
  await it.answer(null, null);
  await it.answer(null, null);
  it.held.send("x".repeat(200_000), "paste");
  await slowly(it, 12);
  expect(it.held.held).toBe(false);
  await it.answer(null, null);
  expect(it.held.held).toBe(false);
});

for (const machine of [undefined, "b"])
  test(`"Send Ctrl+C, then type on" pressed before the clock of ${machine === undefined ? "this" : "another"} computer is known: Ctrl+C goes out with the answer, alone`, async () => {
    const it = rig(machine);
    it.held.send("a");
    await it.answer(near, far);
    it.held.ended();
    it.ended({ by: "core", reason: "late_input", from: 0 });
    it.opened();
    expect(it.held.held).toBe(true);
    const before = it.took.length;
    it.held.interruptAndTypeOn();
    it.held.send("next line\r");
    expect([it.took.length, it.held.held]).toEqual([before, true]);
    await it.answer(near, far);
    expect([it.took.slice(before).map((each) => each.split(" ").at(-1)), it.held.held]).toEqual([["\u0003"], false]);
    it.held.send("b");
    expect(it.took.at(-1)).toEndWith(" b");
  });

for (const [what, then, held] of [
  ["the person types on instead", (it) => it.held.typeOn(), false],
  ["the answer takes more than 10 s", () => jest.advanceTimersByTime(11 * S), true],
  ["the program is lost and started again", (it) => (it.held.programLost(), it.held.lost([], "restarted")), true],
  ["the program is lost", (it) => it.held.programLost(), true],
  ["the program turns out to be another one", (it) => it.held.lost([], "restarted"), true],
  ["the view is left", (it) => it.held.lost([], "left"), true],
] as [string, (it: ReturnType<typeof rig>) => void, boolean][])
  test(`a press on "Send Ctrl+C" waits for the clock, and ${what}: no Ctrl+C goes out later`, async () => {
    const it = rig(undefined);
    it.held.send("a");
    await it.answer(near);
    it.ended({ by: "core", reason: "late_input", from: 0 });
    it.opened();
    const before = it.took.length;
    it.held.interruptAndTypeOn();
    then(it);
    await it.answer(near);
    expect([it.took.length, it.held.held]).toEqual([before, held]);
  });

test('a press on "Send Ctrl+C" while the line to another computer is dead: it goes into the new stream, alone', async () => {
  const it = rig("b");
  it.held.send("a");
  await it.answer(near, far);
  it.held.send("b");
  jest.advanceTimersByTime(12 * S);
  expect(it.held.held).toBe(true);
  it.held.interruptAndTypeOn();
  jest.advanceTimersByTime(2 * S);
  await it.answer(near, far);
  const before = it.took.length;
  it.opened();
  await it.answer(near, far);
  expect([it.took.slice(before).map((each) => each.split(" ").at(-1)), it.held.held]).toEqual([["\u0003"], false]);
});

test("another machine was silent for 10 s, and what was typed was said to be in doubt: it is not called late as well", async () => {
  for (const clock of [far, null]) {
    const it = rig("b");
    it.held.send("a");
    // oxlint-disable-next-line no-await-in-loop -- one host after the other
    await it.answer(near, clock);
    it.held.send("b");
    jest.advanceTimersByTime(12 * S);
    expect(it.held.held).toBe(true);
    it.held.typeOn();
    const answers = async (left: number): Promise<void> => {
      if (left === 0) return;
      await it.answer(near, clock);
      jest.advanceTimersByTime(1.1 * S);
      return answers(left - 1);
    };
    // oxlint-disable-next-line no-await-in-loop -- as above
    await answers(4);
    expect(it.cameLate).toEqual([]);
  }
});

/**
 * Typing as the line falls silent: "a" has its answer, "b" arrives `gapMs` before the silence and its answer does not, "c"
 * is typed into it. The host's clock stands still for `pausedMs` of the 12 s.
 */
async function stalled(
  it: ReturnType<typeof rig>,
  at: "own" | "far",
  { gapMs, pausedMs }: { gapMs: number; pausedMs: number },
) {
  let now = 100_000;
  const goes = (ms: number, hostMs = ms): void => {
    jest.advanceTimersByTime(ms);
    now += hostMs;
  };
  const answer = (): Promise<void> => it.answer(at === "own" ? { ...near, now } : near, { ...far, now });
  it.held.send("a");
  await answer();
  goes(20);
  await answer();
  goes(300);
  it.held.send("b");
  goes(gapMs);
  it.held.send("c");
  for (let second = 0; second < 12; second += 1) {
    goes(1 * S, 0);
    // Another machine's silence would be told as a doubt.
    it.stream()?.prints();
  }
  now += 12 * S - pausedMs;
  return { goes, answer };
}

for (const at of ["own", "far"] as const) {
  for (const gapMs of [0, 20, 500])
    test(`somebody types as the line stalls, ${gapMs} ms before it, on ${at === "own" ? "this" : "another"} computer: only what the host refused is said`, async () => {
      const it = rig(at === "own" ? undefined : "b");
      const { goes, answer } = await stalled(it, at, { gapMs, pausedMs: 0 });
      it.ended({ by: "core", reason: "late_input", from: 2 });
      await answer();
      goes(100);
      await answer();
      goes(1.1 * S);
      await answer();
      goes(100);
      await answer();
      expect([it.cameLate, it.held.held]).toEqual([[], true]);
    });

  for (const pausedMs of [3 * S, 9 * S, 12 * S])
    test(`the host of ${at === "own" ? "this" : "another"} computer was paused for ${pausedMs / S} s of a silence of 12 s: it is told`, async () => {
      const it = rig(at === "own" ? undefined : "b");
      const { answer } = await stalled(it, at, { gapMs: 20, pausedMs });
      await answer();
      await answer();
      expect(it.cameLate).toEqual(["late"]);
    });

  test(`a key ran late on a paused host of ${at === "own" ? "this" : "another"} computer, and the next is refused: both are told`, async () => {
    const it = rig(at === "own" ? undefined : "b");
    const { goes, answer } = await stalled(it, at, { gapMs: 20, pausedMs: 12 * S });
    it.ended({ by: "core", reason: "late_input", from: 2 });
    await answer();
    goes(1.1 * S);
    await answer();
    await answer();
    expect([it.cameLate, it.held.held]).toEqual([["late"], true]);
  });
}

test("the host's clock is not read yet, since the line stands still again: the word waits, and comes with the reading", async () => {
  const it = rig(undefined);
  const { goes, answer } = await stalled(it, "own", { gapMs: 20, pausedMs: 12 * S });
  await it.answerOldest();
  expect(it.cameLate).toEqual([]);
  goes(8 * S);
  expect(it.cameLate).toEqual([]);
  // That reading took too long to say anything, and what is not known to be in time is told.
  await answer();
  expect(it.cameLate).toEqual(["late"]);
});

const LAID_DOWN = 30 * 60 * S;
for (const [what, { slept, setBy, hostWentOn, clock }, told] of [
  ["page and host sleep together (#5375)", { slept: LAID_DOWN, setBy: 0, hostWentOn: 0, clock: true }, false],
  [
    "the page's clock runs on through the sleep, the host's does not (#5375)",
    { slept: 0, setBy: 0, hostWentOn: 0, clock: true },
    false,
  ],
  [
    "only the page sleeps: the host judged the key",
    { slept: LAID_DOWN, setBy: 0, hostWentOn: LAID_DOWN, clock: true },
    false,
  ],
  [
    "only the page sleeps, and its clock is set by an hour meanwhile",
    { slept: LAID_DOWN, setBy: 60 * 60 * S, hostWentOn: LAID_DOWN, clock: true },
    false,
  ],
  ["the page is held up for 25 s, the host is not", { slept: 0, setBy: 0, hostWentOn: 25 * S, clock: true }, false],
  ["a nap of 5 s together", { slept: 5 * S, setBy: 0, hostWentOn: 0, clock: true }, false],
  ["a host without a clock", { slept: LAID_DOWN, setBy: 0, hostWentOn: 0, clock: false }, false],
] as const)
  for (const machine of [undefined, "b"])
    test(`a key is on its way to ${machine === undefined ? "this computer" : "another one"} as ${what}: ${told ? "it may have come late" : "not a word"}`, async () => {
      const it = rig(machine);
      let now = 100_000;
      const goes = (ms: number): void => {
        jest.advanceTimersByTime(ms);
        now += ms;
      };
      const reads = (): unknown => (clock ? { v: 1, core: machine === undefined ? NEAR : FAR, now } : null);
      const answer = (): Promise<void> => it.answer(machine === undefined ? reads() : near, reads());
      it.held.send("a");
      await answer();
      goes(2 * S);
      await answer();
      it.held.send("b");
      goes(20);
      if (slept === 0) {
        // A page whose timers did not run, though its clocks did: 25 s in one go.
        const [ran, wall] = [performance.now(), Date.now()];
        const running = spyOn(performance, "now");
        running.mockImplementation(() => ran + Date.now() - wall);
        setSystemTime(new Date(Date.now() + 25 * S));
        now += hostWentOn;
        goes(1_100);
        await answer();
        await answer();
        await answer();
        running.mockRestore();
      } else {
        setSystemTime(new Date(Date.now() + slept + setBy));
        now += hostWentOn;
        // The question behind the key goes out by now, if it had not.
        goes(1_100);
        await answer();
        await answer();
        await answer();
      }
      expect([it.cameLate, it.held.held]).toEqual([told ? ["late"] : [], false]);
    });

test("a key had its answer before page and host went to sleep: not a word after it", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer({ ...near, now: 100_000 });
  jest.advanceTimersByTime(20);
  await it.answer({ ...near, now: 100_020 });
  setSystemTime(new Date(Date.now() + LAID_DOWN));
  jest.advanceTimersByTime(300);
  it.held.send("b");
  await it.answer({ ...near, now: 100_320 });
  jest.advanceTimersByTime(20);
  await it.answer({ ...near, now: 100_340 });
  await it.answer({ ...near, now: 100_340 });
  expect([it.cameLate, it.took.length]).toEqual([[], 2]);
});

// What the host takes by its clock is 10 s old at most; by how long that clock had stood still it is older in truth.
for (const at of ["own", "far"] as const)
  for (const wayMs of [20, 150, 400])
    for (const ageMs of [10_000, 10_100, 10_300, 10_600, 11_000, 11_300, 11_600, 13_000, 40_000])
      test(`a key ${ageMs / S} s old that a paused host on ${at === "own" ? "this" : "another"} computer took is told, over a line of ${wayMs} ms`, async () => {
        const it = rig(at === "own" ? undefined : "b");
        let now = 100_000;
        const goes = (ms: number): void => void (jest.advanceTimersByTime(ms), (now += ms));
        const reads = async (): Promise<void> => {
          // The host reads its clock right away, and the answer takes the whole way: the most a reading can be wrong.
          const read = now;
          goes(wayMs);
          await it.answer(at === "own" ? { ...near, now: read } : near, { ...far, now: read });
        };
        it.held.send("a");
        await reads();
        goes(200);
        await reads();
        goes(2 * S);
        it.held.send("b");
        for (let left = ageMs; left > 0; left -= 500) {
          jest.advanceTimersByTime(Math.min(left, 500));
          it.stream()?.prints();
        }
        now += Math.min(ageMs, 10 * S);
        await it.answerOldest();
        goes(20);
        await reads();
        await reads();
        await reads();
        expect(it.cameLate).toEqual(["late"]);
      });

test("a host without a clock: what counts is how long the line stood still, not the second for which the question waited", async () => {
  const it = rig(undefined);
  it.held.send("a");
  await it.answer(null);
  jest.advanceTimersByTime(20);
  await it.answer(null);
  jest.advanceTimersByTime(100);
  it.held.send("b");
  jest.advanceTimersByTime(10.3 * S);
  await it.answer(null);
  await it.answer(null);
  expect(it.cameLate).toEqual([]);
});

test("a key waited 800 ms in the page before it went out: it is as old as its press says", async () => {
  const it = rig(undefined);
  let now = 100_000;
  const goes = (ms: number, hostMs = ms): void => void (jest.advanceTimersByTime(ms), (now += hostMs));
  it.held.send("a");
  await it.answer({ ...near, now });
  goes(20);
  await it.answer({ ...near, now });
  goes(2 * S);
  const pressed = momentNow();
  goes(800);
  const { held } = it;
  held.send("b", "key", pressed);
  // It arrives 10.3 s after the press. The host was paused for 0.5 s, so it counts 9.8 s.
  goes(9.5 * S, 9 * S);
  await it.answer({ ...near, now });
  await it.answer({ ...near, now });
  await it.answer({ ...near, now });
  expect(it.cameLate).toEqual(["late"]);
});
