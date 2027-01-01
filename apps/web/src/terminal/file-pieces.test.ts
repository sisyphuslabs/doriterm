import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { HcTimeoutError } from "@doriface/client";
import { HcRpcError } from "@doriface/protocol";
import { FIRST_PIECE_BYTES, MAX_PIECE_BYTES, MIN_PIECE_BYTES, nextPiece } from "./file-pieces.ts";
import { sendFiles } from "./file-send.ts";

const bytes = (size: number, seed: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length: size }, (_, at) => (at * 31 + seed) & 0xff);
const bin = (name: string, size: number, seed = 1): File => new File([bytes(size, seed)], name);
const decoded = (data: unknown): Uint8Array => Uint8Array.from(atob(String(data)), (char) => char.charCodeAt(0));
const rpc = (kind: string, message = kind): HcRpcError => new HcRpcError({ code: -32000, message, data: { kind } });

afterEach(() => mock.restore());

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Call {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/**
 * A core that takes puts whole and in pieces as herdr-core does: a piece only at the offset it has reached, a file only
 * once it is whole. Every answer waits for `answer()`, so a test sees what is on the way at any moment.
 */
function core(
  options: {
    readonly features?: readonly string[];
    readonly fail?: (call: Call) => Error | undefined;
    /** Calls the core never answers: only their own time limit ends them. */
    readonly silent?: (call: Call) => boolean;
  } = {},
) {
  const calls: Call[] = [];
  const landed = new Map<string, Uint8Array>();
  const parts = new Map<string, { readonly name: string; readonly total: number; got: Uint8Array }>();
  const waiting: (() => void)[] = [];
  const land = (name: string, data: Uint8Array) => {
    const path = landed.has(`/t1/${name}`) ? `/t1/2-${name}` : `/t1/${name}`;
    landed.set(path, data);
    return { path, bytes: data.byteLength };
  };
  const run = ({ method, params }: Call): object => {
    const transfer = String(params["transfer"]);
    if (method === "terminal.put") return land(String(params["name"]), decoded(params["data"]));
    if (method === "terminal.put_begin") {
      parts.set(transfer, { name: String(params["name"]), total: Number(params["bytes"]), got: new Uint8Array(0) });
      return { transfer };
    }
    if (method === "terminal.put_abort") {
      parts.delete(transfer);
      return {};
    }
    const part = parts.get(transfer);
    if (part === undefined) throw rpc("not_found");
    if (method === "terminal.put_chunk") {
      if (params["offset"] !== part.got.byteLength) throw rpc("invalid_params");
      const piece = decoded(params["data"]);
      const got = new Uint8Array(part.got.byteLength + piece.byteLength);
      got.set(part.got);
      got.set(piece, part.got.byteLength);
      part.got = got;
      return { bytes: part.got.byteLength };
    }
    parts.delete(transfer);
    if (part.got.byteLength !== part.total) throw rpc("invalid_params");
    return land(part.name, part.got);
  };
  const connection = {
    closed: false,
    features: new Set(options.features ?? ["put_chunks"]),
    call: (method: string, params: Record<string, unknown>, limit?: { readonly timeoutMs?: number }) =>
      connection.callByName(method, params, limit),
    callByName: async (method: string, params: Record<string, unknown>, limit?: { readonly timeoutMs?: number }) => {
      if (connection.closed) throw new Error("connection is closed");
      const call = { method, params };
      calls.push(call);
      if (options.silent?.(call) === true) {
        const timeoutMs = limit?.timeoutMs;
        await turn();
        if (timeoutMs === undefined) return new Promise<never>(() => undefined);
        throw new HcTimeoutError(method, timeoutMs);
      }
      await new Promise<void>((resolve) => waiting.push(resolve));
      const error = options.fail?.(call);
      if (error !== undefined) throw error;
      return run(call);
    },
  };
  return {
    calls,
    landed,
    parts,
    connection,
    methods: () => calls.map((call) => call.method),
    waiting: () => waiting.length,
    /** Answers everything on the way until nothing more is sent; `seen` gets what was on the way each time. */
    async drain(seen: (onTheWay: readonly Call[]) => void = () => undefined): Promise<void> {
      await turn();
      if (waiting.length === 0) return;
      seen(calls.slice(-waiting.length));
      for (const go of waiting.splice(0)) go();
      return this.drain(seen);
    },
    turn,
  };
}

/** What the person is told when the connection is lost under the call `lost`. */
const lostAt = async (lost: string) => {
  const far = core({
    fail: ({ method }) => {
      if (method !== lost) return undefined;
      far.connection.closed = true;
      return new Error("could not resume the session");
    },
  });
  const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)]);
  await far.drain();
  return (await sent).refused;
};

describe("nextPiece", () => {
  const roundTrip = 100;
  const after = (size: number, sendingMs: number): number => nextPiece(size, roundTrip + sendingMs, roundTrip);

  test("doubles while the line is quick, up to the most a relay window takes, and keeps a piece near a third of a second", () => {
    expect(after(FIRST_PIECE_BYTES, 10)).toBe(2 * FIRST_PIECE_BYTES);
    expect(after(MAX_PIECE_BYTES, 10)).toBe(MAX_PIECE_BYTES);
    expect(after(200_000, 350)).toBe(200_000);
    expect(after(200_000, 700)).toBe(100_000);
    expect(after(MIN_PIECE_BYTES, 5_000)).toBe(MIN_PIECE_BYTES);
  });

  test("an answer as quick as the quickest one says that the line can take more", () => {
    expect(nextPiece(FIRST_PIECE_BYTES, 5, 5)).toBe(2 * FIRST_PIECE_BYTES);
  });
});

describe("a file sent in pieces (#5063)", () => {
  test("goes one piece at a time, each at the offset the core has reached, and lands whole", async () => {
    // How many pieces there are depends on how long the answers take: here none.
    spyOn(performance, "now").mockReturnValue(0);
    const far = core();
    const size = FIRST_PIECE_BYTES + 2 * FIRST_PIECE_BYTES + 5;
    const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", size)]);
    await far.turn();
    expect(far.waiting()).toBe(1);
    await far.drain();
    expect((await sent).texts).toEqual(["/t1/a.bin"]);
    expect(far.landed.get("/t1/a.bin")).toEqual(bytes(size, 1));
    expect(far.methods()).toEqual([
      "terminal.put_begin",
      "terminal.put_chunk",
      "terminal.put_chunk",
      "terminal.put_chunk",
      "terminal.put_finish",
    ]);
  });

  test("several files, two of the same name, never have more than one piece on the way, and all land whole", async () => {
    const far = core();
    const files = [bin("a.bin", 2 * MAX_PIECE_BYTES, 1), bin("a.bin", MAX_PIECE_BYTES + 1, 2), bin("small.bin", 9, 3)];
    const sent = sendFiles(far.connection as never, "t1", files);
    let most = 0;
    await far.drain((onTheWay) => {
      most = Math.max(most, onTheWay.filter((call) => call.params["data"] !== undefined).length);
    });
    expect(most).toBe(1);
    expect((await sent).refused).toEqual([]);
    expect([...far.landed.values()].map((data) => data.byteLength).toSorted((a, b) => a - b)).toEqual([
      9,
      MAX_PIECE_BYTES + 1,
      2 * MAX_PIECE_BYTES,
    ]);
    expect(far.landed.size).toBe(3);
  });

  test("goes whole, as before, to a core without the feature, to another machine and when it fits one piece", async () => {
    const old = core({ features: [] });
    const far = core();
    const sends = [
      sendFiles(old.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)]),
      sendFiles(far.connection as never, "box/t1", [bin("b.bin", FIRST_PIECE_BYTES + 1)]),
      sendFiles(far.connection as never, "t1", [bin("c.bin", FIRST_PIECE_BYTES)]),
    ];
    await Promise.all([old.drain(), far.drain()]);
    expect((await Promise.all(sends)).flatMap((sent) => sent.texts)).toEqual(["/t1/a.bin", "/t1/b.bin", "/t1/c.bin"]);
    expect([...old.methods(), ...far.methods()]).toEqual(["terminal.put", "terminal.put", "terminal.put"]);
  });

  test("goes whole when the core has no room for another transfer", async () => {
    const far = core({ fail: ({ method }) => (method === "terminal.put_begin" ? rpc("unavailable") : undefined) });
    const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)]);
    await far.drain();
    expect((await sent).texts).toEqual(["/t1/a.bin"]);
    expect(far.methods()).toEqual(["terminal.put_begin", "terminal.put"]);
  });

  test("gives up what it sent when a piece is refused, and says that the file was not sent", async () => {
    const far = core({ fail: ({ method }) => (method === "terminal.put_chunk" ? rpc("finished") : undefined) });
    const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)]);
    await far.drain();
    expect((await sent).refused).toEqual(["a.bin was not sent (finished)"]);
    expect([far.methods().at(-1), far.parts.size, far.landed.size]).toEqual(["terminal.put_abort", 0, 0]);
  });

  test.each([
    ["terminal.put_begin", "a.bin was not sent. Your host stopped answering while it was on its way."],
    ["terminal.put_chunk", "a.bin was not sent. Your host stopped answering while it was on its way."],
    [
      "terminal.put_finish",
      "The connection was interrupted while a.bin was being sent. It may have arrived, so check before you send it again.",
    ],
  ])("a %s that is never answered ends that file only, and the one behind it lands", async (silent, told) => {
    const transfers = new Set<unknown>();
    const far = core({
      silent: ({ method, params }) => {
        if (method === silent && transfers.size === 0) transfers.add(params["transfer"]);
        return method === silent && transfers.has(params["transfer"]);
      },
    });
    const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1), bin("b.bin", 9)]);
    for (let round = 0; round < 8; round++) {
      // oxlint-disable-next-line no-await-in-loop -- each round answers what the one before it let go out
      await far.drain();
    }
    expect(await sent).toMatchObject({ texts: ["/t1/b.bin"], refused: [told] });
    expect([far.methods().includes("terminal.put_abort"), far.parts.size]).toEqual([true, 0]);
  });

  test("a connection lost before the last call sent nothing; lost under the last call, the file may have arrived", async () => {
    expect(await lostAt("terminal.put_chunk")).toEqual(["a.bin was not sent (could not resume the session)"]);
    expect(await lostAt("terminal.put_finish")).toEqual([
      "The connection was interrupted while a.bin was being sent. It may have arrived, so check before you send it again.",
    ]);
  });
});

test("removing a draft file aborts between pieces before the file is committed", async () => {
  const far = core();
  const stop = new AbortController();
  const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)], { signal: stop.signal });
  await far.drain(() => stop.abort());
  expect((await sent).texts).toEqual([]);
  expect(far.methods()).toContain("terminal.put_abort");
  expect(far.landed.size).toBe(0);
});

test("draft progress counts acknowledged bytes in each piece", async () => {
  const far = core();
  const progress: number[] = [];
  const total = FIRST_PIECE_BYTES + 1;
  const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", total)], {
    progress: (fraction) => progress.push(fraction),
  });
  await far.drain();
  expect((await sent).texts).toEqual(["/t1/a.bin"]);
  expect(progress).toEqual([FIRST_PIECE_BYTES / total, 1]);
});

test("a large whole-file fallback yields to cancellation before issuing terminal.put", async () => {
  const stop = new AbortController();
  const far = core({ features: [] });
  const sent = sendFiles(far.connection as never, "t1", [bin("large", 1 << 20)], { signal: stop.signal });
  await turn();
  stop.abort();
  await far.drain();
  expect((await sent).refused).toHaveLength(1);
  expect(far.methods()).toEqual([]);
});

test("removal sends put_abort even before a pending chunk is acknowledged", async () => {
  const far = core();
  const stop = new AbortController();
  const sent = sendFiles(far.connection as never, "t1", [bin("a.bin", FIRST_PIECE_BYTES + 1)], { signal: stop.signal });
  let interrupted = false;
  await far.drain((calls) => {
    if (calls[0]?.method === "terminal.put_chunk") {
      stop.abort();
      interrupted = far.methods().at(-1) === "terminal.put_abort";
    }
  });
  expect((await sent).texts).toEqual([]);
  expect(interrupted).toBe(true);
  expect(far.methods().filter((method) => method === "terminal.put_abort")).toHaveLength(1);
  expect(far.parts.size).toBe(0);
});
