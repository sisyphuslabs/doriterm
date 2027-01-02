import { afterEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import {
  encodeFrame,
  encodeInputMark,
  type Frame,
  FrameDecoder,
  FrameKind,
  INPUT_MARK_KIND,
  type InputMark,
  RPC_CHANNEL,
  TAKEN_FOR_MS,
} from "@doriface/protocol";
import type { Link } from "../link.ts";
import { FakeCore } from "../testing/fake-core.ts";
import { HELLO } from "../testing/hc-session.ts";
import { withoutLateInput } from "./late-input.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CORE = "00d1f2a3b4c5d6e7f8091a2b3c4d5e6f";
const OTHER_CORE = "ffd1f2a3b4c5d6e7f8091a2b3c4d5e6f";
const HELLO_REPLY = encoder.encode(`{"jsonrpc":"2.0","id":0,"result":{"framed":true,"core":{"id":"${CORE}"}}}\n`);
const KEY = { paste: false, breaks: false, behindPaste: false, behindUpload: false };
const S = 1000;

/** Letters behind a terminal's letters go out this much later, with all that came meanwhile (signal-space.ts). */
const lettersGo = (): void => void jest.advanceTimersByTime(2);
afterEach(() => void jest.useRealTimers());

const bytesOf = (...parts: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts));
const data = (channel: number, text: string): Uint8Array => encodeFrame(channel, FrameKind.Data, encoder.encode(text));
const marked = (channel: number, text: string, mark: Partial<InputMark> & Pick<InputMark, "at">): Uint8Array =>
  bytesOf(encodeInputMark(channel, { core: CORE, n: 0, ...KEY, ...mark }), data(channel, text));
const rpc = (id: number, method: string, params: object): Uint8Array =>
  data(RPC_CHANNEL, JSON.stringify({ jsonrpc: "2.0", id, method, params }));
const shown = ({ channel, kind, payload }: Frame): string => `${channel}/${kind} ${decoder.decode(payload)}`;

interface Rig {
  readonly core: FakeCore;
  readonly link: Link;
  /** What the page got after the hello's answer. */
  readonly page: () => Uint8Array;
  /** The input the core got, by terminal. */
  readonly typed: (channel: number) => string;
  time: number;
}

/** A page's link through the filter, past the framed hello. `clock` "real" leaves the filter its own. */
async function rig(clock: "own" | "real" = "own"): Promise<Rig> {
  const core = new FakeCore();
  const got: Uint8Array[] = [];
  const it = {
    time: 1_000_000,
    core,
    page: () => bytesOf(...got).subarray(HELLO_REPLY.byteLength),
    typed: (channel: number) =>
      core
        .frames()
        .filter((frame) => frame.channel === channel && frame.kind === FrameKind.Data)
        .map((frame) => decoder.decode(frame.payload))
        .join(""),
  };
  const link = withoutLateInput(core, () => {}, ...(clock === "own" ? [() => it.time] : []));
  link.onData((bytes) => void got.push(bytes.slice()));
  await link.send(HELLO);
  await core.reply(HELLO_REPLY);
  return Object.assign(it, { link });
}

const clockAnswer = async ({ link, page }: Rig): Promise<{ readonly now: number; readonly oldest: number }> => {
  const before = page().byteLength;
  await link.send(rpc(9, "doc.get", { name: "doriface-clock" }));
  const [answer] = new FrameDecoder().push(page().subarray(before));
  return JSON.parse(decoder.decode(answer?.payload)).result.value;
};
const clockOf = async (it: Rig): Promise<number> => (await clockAnswer(it)).now;

describe("input typed too long ago does not reach the terminal (#5286)", () => {
  /** What the page sent, each at its second of arrival, and the input that reached the terminal of it. */
  type Sent = readonly [arrives: number, text: string, typedAt: number, mark?: Partial<InputMark>];
  const paste = { paste: true };
  const lines = { paste: true, breaks: true };
  const behind = { behindPaste: true };
  const upload = { behindUpload: true };
  const cases: readonly (readonly [what: string, sent: readonly Sent[], typed: string])[] = [
    ["a key 10 s old is typed", [[10, "a", 0]], "a"],
    ["a key more than 10 s old is not", [[10.1, "a", 0]], ""],
    [
      "a line typed before the silence and its Enter: neither",
      [
        [20, "ls", 0],
        [20, "\r", 1],
      ],
      "",
    ],
    [
      "what is typed after the silence, behind the late key: not either",
      [
        [20, "ls", 0],
        [20, "\r", 20],
      ],
      "",
    ],
    ["a key 2 s ahead of the clock is typed", [[0, "a", 2]], "a"],
    ["a key further ahead is not: nobody knows its age", [[0, "a", 2.1]], ""],
    [
      "a late paste without a line break is typed, its Enter is not",
      [
        [20, "ls", 0, paste],
        [20, "\r", 1, behind],
      ],
      "ls",
    ],
    ["a late paste with a line break is not", [[20, "ls\nps", 0, lines]], ""],
    [
      "a long paste that keeps coming is typed, with the Enter behind it",
      [
        [4, "1\n", 0, lines],
        [13, "2\n", 0, lines],
        [22, "3\n", 0, lines],
        [22, "\r", 1, behind],
      ],
      "1\n2\n3\n\r",
    ],
    [
      "a paste that stood still in the middle ends there",
      [
        [1, "1\n", 0, lines],
        [12, "2\n", 0, lines],
        [12, "\r", 11, behind],
      ],
      "1\n",
    ],
    [
      "a key pressed after the paste stood still is typed",
      [
        [1, "a", 0, paste],
        [20, "b", 0, paste],
        [22, "\r", 12, behind],
      ],
      "ab\r",
    ],
  ];
  for (const [what, sent, typed] of cases) {
    test(what, async () => {
      const it = await rig();
      const start = it.time;
      for (const [arrives, text, typedAt, mark] of sent) {
        it.time = start + arrives * S;
        void it.link.send(marked(4, text, { ...mark, at: start + typedAt * S }));
      }
      expect(it.typed(4)).toBe(typed);
    });
  }

  for (const [what, silent, typed] of [
    ["goes on", 0, "\r"],
    ["stood still for 10 s", 11, ""],
  ] as const) {
    test(`a key behind an upload that ${what}: ${typed === "" ? "not typed" : "typed, however slow the line"}`, async () => {
      const it = await rig();
      const at = it.time;
      for (let piece = 0; piece < 4; piece += 1) {
        it.time += 9 * S;
        void it.link.send(rpc(piece, "blob.put", {}));
      }
      it.time += silent * S;
      await it.link.send(marked(4, "\r", { ...upload, at }));
      expect(it.typed(4)).toBe(typed);
    });
  }
});

describe("what counts as silence", () => {
  const LINES = { paste: true, breaks: true };

  test("input without a mark is input: the terminal's line did not stand still, before its first mark either", async () => {
    jest.useFakeTimers();
    const it = await rig();
    const start = it.time;
    for (let second = 0; second <= 15; second += 1) {
      it.time = start + second * S;
      void it.link.send(data(4, "."));
      void it.link.send(second === 0 ? marked(5, "", { ...LINES, at: start }) : data(5, "."));
      lettersGo();
    }
    const enter = { at: start + S, behindPaste: true };
    await it.link.send(bytesOf(marked(4, "\r", enter), marked(5, "\r", enter)));
    expect([it.typed(4).at(-1), it.typed(5).at(-1)]).toEqual(["\r", "\r"]);
  });

  test("a paste on a very slow line never stands still, though each piece takes longer than 10 s", async () => {
    const it = await rig();
    const start = it.time;
    const piece = "x".repeat(16 * 1024 - 1);
    const paste = bytesOf(...[0, 1, 2].map((n) => marked(4, `${piece}\n`, { ...LINES, at: start, n })));
    for (let at = 0; at < paste.byteLength; at += 1500) {
      void it.link.send(paste.subarray(at, at + 1500));
      it.time += S;
    }
    expect(it.typed(4)).toHaveLength(3 * 16 * 1024);
  });
});

describe("a marked piece is judged once it is whole", () => {
  const LINES = { paste: true, breaks: true };
  const PIECE = `${"x".repeat(16 * 1024 - 1)}\n`;
  /** Where the piece is cut: inside its text, its mark and its header having arrived. */
  const CUT = 5000;

  const BEFORE = marked(4, "", { ...LINES, at: 0 }).byteLength;
  for (const [where, cut] of [
    ["right behind its header", BEFORE],
    ["behind its first byte", BEFORE + 1],
    ["in its middle", BEFORE + PIECE.length / 2],
    ["before its last byte", BEFORE + PIECE.length - 1],
  ] as const) {
    test(`the line falls silent ${where} for more than 10 s: nothing of it is typed, however its rest arrives`, async () => {
      const it = await rig();
      const start = it.time;
      const piece = marked(4, PIECE, { ...LINES, at: start, n: 3 });
      void it.link.send(piece.subarray(0, cut));
      it.time = start + 11 * S;
      // The rest comes in parts, as after a stall: they must not hide the silence before them.
      for (let at = cut; at < piece.byteLength; at += 1000) {
        void it.link.send(piece.subarray(at, at + 1000));
        it.time += 100;
      }
      expect(it.typed(4)).toBe("");
      expect(it.core.frames().map(shown)).toEqual(["4/2 "]);
      expect(new FrameDecoder().push(it.page()).map(shown)).toEqual(['4/2 {"reason":"late_input","from":3}']);
    });
  }

  test("a silence of less than 10 s inside it: it is typed, whole and once", async () => {
    const it = await rig();
    const piece = marked(4, PIECE, { ...LINES, at: it.time });
    void it.link.send(piece.subarray(0, CUT));
    it.time += 9 * S;
    expect(it.typed(4)).toBe("");
    await it.link.send(piece.subarray(CUT));
    expect(it.typed(4)).toBe(PIECE);
  });

  test("keys behind it, for its terminal and another one, come after it, and not later than the line brings them", async () => {
    const it = await rig();
    const piece = marked(4, PIECE, { ...LINES, at: it.time });
    const keys = bytesOf(marked(5, "b", { at: it.time }), marked(4, "\r", { at: it.time, n: 1, behindPaste: true }));
    void it.link.send(piece.subarray(0, CUT));
    void it.link.send(bytesOf(piece.subarray(CUT), keys));
    expect(it.core.frames().map(({ channel, payload }) => [channel, payload.byteLength])).toEqual([
      [4, 16 * 1024],
      [5, 1],
      [4, 1],
    ]);
  });

  test("a key goes to the core in the same turn it arrives in, its frame unchanged", async () => {
    const it = await rig();
    void it.link.send(marked(4, "k", { at: it.time }));
    expect(bytesOf(...it.core.sent)).toEqual(bytesOf(HELLO, data(4, "k")));
  });

  test("the core closes the terminal's stream while it is kept: nothing of it reaches the core, and the line goes on", async () => {
    const it = await rig();
    const piece = marked(4, PIECE, { ...LINES, at: it.time });
    void it.link.send(piece.subarray(0, CUT));
    await it.core.reply(encodeFrame(4, FrameKind.Close));
    await it.link.send(bytesOf(piece.subarray(CUT), marked(5, "b", { at: it.time })));
    expect(it.core.frames().map(shown)).toEqual(["5/0 b"]);
  });

  test("the connection ends while it is kept: the core never got any of it", async () => {
    const it = await rig();
    void it.link.send(marked(4, PIECE, { ...LINES, at: it.time }).subarray(0, CUT));
    it.link.close();
    expect(bytesOf(...it.core.sent)).toEqual(HELLO);
  });

  for (const [what, frame] of [
    ["without a mark", data(4, PIECE)],
    ["longer than a client's piece", marked(4, `${PIECE}y`, { ...LINES, at: 1_000_000 })],
  ] as const) {
    test(`a frame ${what} passes as it comes`, async () => {
      const it = await rig();
      void it.link.send(frame.subarray(0, CUT));
      const before = it.core.sentBytes;
      void it.link.send(frame.subarray(CUT));
      expect(it.core.sentBytes - before).toBe(frame.byteLength - CUT);
    });
  }
});

describe("the end of the refused stream", () => {
  test("both sides are told, the page with the first input not typed, and nothing follows on it either way", async () => {
    jest.useFakeTimers();
    const it = await rig();
    await it.link.send(bytesOf(marked(4, "x", { at: it.time, n: 6 }), marked(5, "y", { at: it.time })));
    const late = it.time - 11 * S;
    await it.link.send(
      bytesOf(marked(4, "\r", { at: late, n: 7 }), data(4, "no mark"), marked(5, "z", { at: it.time })),
    );
    lettersGo();
    await it.core.reply(bytesOf(data(4, "output"), encodeFrame(4, FrameKind.Close), data(5, "more")));
    expect(it.core.frames().map(shown)).toEqual(["4/0 x", "5/0 y", "4/2 ", "5/0 z"]);
    expect(new FrameDecoder().push(it.page()).map(shown)).toEqual(['4/2 {"reason":"late_input","from":7}', "5/0 more"]);
  });

  test("the page's news waits for the end of the frame the core is sending", async () => {
    const it = await rig();
    const output = data(5, "a long line of output");
    await it.core.reply(output.subarray(0, 15));
    await it.link.send(marked(4, "\r", { at: it.time - 11 * S }));
    expect(it.page()).toEqual(output.subarray(0, 15));
    await it.core.reply(output.subarray(15));
    expect(new FrameDecoder().push(it.page()).map(({ channel }) => channel)).toEqual([5, 4]);
  });
});

describe("what this link says itself", () => {
  test("goes in before the next frame of a terminal that prints without a pause", async () => {
    const it = await rig();
    // Three frames, in pieces that never end where a frame does.
    const output = bytesOf(...[0, 1, 2].map(() => encodeFrame(5, FrameKind.Data, new Uint8Array(700))));
    await it.core.reply(output.subarray(0, 1000));
    await it.link.send(
      bytesOf(rpc(3, "doc.get", { name: "doriface-clock" }), marked(4, "\r", { at: it.time - 11 * S })),
    );
    await it.core.reply(output.subarray(1000, 2000));
    expect(new FrameDecoder().push(it.page()).map(({ channel }) => channel)).toEqual([5, 5, 0, 4]);
  });

  for (const [how, taken] of [
    ["never takes", () => new Promise<void>(() => undefined)],
    ["cannot take", () => Promise.reject(new Error("the link is gone"))],
  ] as const) {
    test(`a page that ${how} the clock's answers: the keys behind its questions still go to the core`, async () => {
      const core = new FakeCore();
      const link = withoutLateInput(
        core,
        () => {},
        () => 0,
      );
      let framed = false;
      link.onData(() => {
        if (framed) {
          const settling = taken();
          settling.catch(() => undefined);
          return settling;
        }
        framed = true;
        return undefined;
      });
      await link.send(HELLO);
      await core.reply(HELLO_REPLY);
      const clock = rpc(9, "doc.get", { name: "doriface-clock" });
      await link.send(clock);
      await link.send(clock);
      await link.send(data(4, "key"));
      expect(core.frames().map(shown)).toEqual(["4/0 key"]);
    });
  }
});

describe("everything else passes as it came", () => {
  for (const by of ["the page", "the core"]) {
    test(`a mark without its input is forgotten when ${by} closes the terminal's stream`, async () => {
      const it = await rig();
      await it.link.send(encodeInputMark(4, { core: CORE, n: 0, at: it.time - 11 * S, ...KEY }));
      const close = encodeFrame(4, FrameKind.Close);
      await (by === "the page" ? it.link.send(close) : it.core.reply(close));
      await it.link.send(data(4, "x"));
      expect(it.typed(4)).toBe("x");
    });
  }

  test("a run whose header arrives in pieces reaches the core with its header whole", async () => {
    const it = await rig();
    const run = rpc(1, "terminal.run", { argv: ["sh"] });
    await it.link.send(run.subarray(0, 4));
    expect(it.core.frames()).toEqual([]);
    expect(it.core.sentBytes).toBe(HELLO.byteLength);
    await it.link.send(run.subarray(4));
    expect(it.core.sent[1]?.subarray(0, 9)).toEqual(run.subarray(0, 9));
  });

  test("input without a mark behind a marked key: a terminal's own answers have none, and no age", async () => {
    const it = await rig();
    await it.link.send(marked(4, "key", { at: it.time }));
    it.time += 20 * S;
    await it.link.send(data(4, "\u001b[?1;2c"));
    expect(it.typed(4)).toBe("key\u001b[?1;2c");
  });

  const page = bytesOf(
    data(4, "typed by a page of today"),
    rpc(1, "doc.get", { name: "doriface-host" }),
    rpc(2, "doc.get", { name: "doriface-clock", on: "b" }),
    encodeInputMark(4, { core: OTHER_CORE, n: 3, at: 0, ...KEY }),
    data(4, "for another computer, which judges it"),
    encodeFrame(4, INPUT_MARK_KIND, new Uint8Array(3)),
    encodeFrame(0, FrameKind.Data),
    data(4, "x".repeat(2000)),
    encodeFrame(4, FrameKind.Close),
  );
  const core = bytesOf(data(4, "output"), encodeFrame(4, FrameKind.Credit, new Uint8Array(4)), data(0, "{}"));

  test("byte for byte, wherever the pieces are cut", async () => {
    jest.useFakeTimers();
    await Promise.all(
      Array.from({ length: 40 }, async (_, less) => {
        const size = less + 1;
        const it = await rig();
        for (let at = 0; at < page.byteLength; at += size) void it.link.send(page.subarray(at, at + size));
        lettersGo();
        for (let at = 0; at < core.byteLength; at += size) void it.core.reply(core.subarray(at, at + size));
        expect(bytesOf(...it.core.sent)).toEqual(bytesOf(HELLO, page));
        expect(it.page()).toEqual(core);
      }),
    );
  });

  test("a mark is found wherever it is cut", async () => {
    await Promise.all(
      Array.from({ length: 40 }, async (_, less) => {
        const size = less + 1;
        const it = await rig();
        const sent = bytesOf(marked(4, "in time", { at: it.time }), marked(4, "late", { at: it.time - 11 * S, n: 1 }));
        for (let at = 0; at < sent.byteLength; at += size) void it.link.send(sent.subarray(at, at + size));
        expect(it.core.frames().map(shown)).toEqual(["4/0 in time", "4/2 "]);
      }),
    );
  });

  test("a frame longer than any core reads, and all behind it", async () => {
    const it = await rig();
    const broken = bytesOf(new Uint8Array([4, 0, 0, 0, 0, 255, 255, 255, 255]), marked(4, "\r", { at: 0 }));
    await it.link.send(broken);
    expect(bytesOf(...it.core.sent)).toEqual(bytesOf(HELLO, broken));
  });
});

describe("the clock a page reads", () => {
  test("is asked of the core when this host could not read the core's answer to the hello, never swallowed", async () => {
    const core = new FakeCore();
    const link = withoutLateInput(core, () => {});
    link.onData(() => undefined);
    await link.send(HELLO);
    await core.reply(bytesOf(encoder.encode("a line that is not JSON\n"), HELLO_REPLY));
    const question = rpc(3, "doc.get", { name: "doriface-clock" });
    await link.send(question);
    expect(bytesOf(...core.sent)).toEqual(bytesOf(HELLO, question));
  });

  test("is answered by this host for its own core, and by nobody here for another machine", async () => {
    const it = await rig();
    await it.link.send(rpc(3, "doc.get", { name: "doriface-clock" }));
    await it.link.send(rpc(4, "doc.get", { name: "doriface-clock", on: "b" }));
    expect(it.core.frames()).toHaveLength(1);
    const [answer] = new FrameDecoder().push(it.page());
    const value = { v: 1, core: CORE.slice(0, 16), now: it.time };
    expect(JSON.parse(decoder.decode(answer?.payload))).toMatchObject({ id: 3, result: { value } });
  });

  afterEach(() => void setSystemTime());
  for (const [what, hours] of [
    ["back", -1],
    ["forward", 1],
  ] as const) {
    test(`does not move when the computer's clock is set ${what}: old input stays old and new input new`, async () => {
      const it = await rig("real");
      const before = await clockOf(it);
      setSystemTime(new Date(Date.now() + hours * 3600 * S));
      expect(Math.abs((await clockOf(it)) - before)).toBeLessThan(5 * S);
      await it.link.send(marked(4, "new", { at: before }));
      await it.link.send(marked(5, "old", { at: before - 15 * S }));
      expect([it.typed(4), it.typed(5)]).toEqual(["new", ""]);
    });
  }
});

test("the clock's answer says how old the oldest key was that this host took in the last 11 minutes", async () => {
  jest.useFakeTimers();
  const it = await rig();
  const start = it.time;
  const oldest = async (): Promise<number> => (await clockAnswer(it)).oldest;
  const said = [await oldest()];
  it.time = start + 9_500;
  // Two terminals: the greater age counts, in whatever order they come.
  await it.link.send(bytesOf(marked(1, "a", { at: start }), marked(2, "b", { at: it.time - 20 })));
  said.push(await oldest());
  // One that was refused was not taken, and a paste may be old.
  await it.link.send(marked(3, "c", { at: start - 60_000 }));
  await it.link.send(marked(4, "d", { at: start - 50_000, paste: true }));
  said.push(await oldest());
  it.time += TAKEN_FOR_MS;
  await it.link.send(marked(2, "e", { at: it.time - 300 }));
  lettersGo();
  said.push(await oldest());
  it.time += 1;
  said.push(await oldest());
  expect(said).toEqual([0, 9_500, 9_500, 9_500, 300]);
  expect([it.typed(1), it.typed(2), it.typed(3), it.typed(4)]).toEqual(["a", "be", "", "d"]);
});
