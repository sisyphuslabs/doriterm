import { describe, expect, spyOn, test } from "bun:test";
import { encodeFrame, type Frame, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { attachAfterRun } from "./attach-after-run.ts";
import type { Link } from "./link.ts";
import { type RunStarted, runTokens, TOKEN_VAR } from "./resume/run-tokens.ts";
import { FakeCore } from "./testing/fake-core.ts";
import { HELLO } from "./testing/hc-session.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HELLO_REPLY = encoder.encode('{"jsonrpc":"2.0","id":0,"result":{"framed":true}}\n');
const NAME = "opened-0a1b2c3d4e5f";

const rpc = (id: number, method: string, params: object): Uint8Array =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify({ jsonrpc: "2.0", id, method, params })));
const RUN = rpc(1, "terminal.run", { name: NAME, argv: ["sh"] });
const ATTACH = rpc(2, "terminal.attach", { terminal: NAME, cols: 80, rows: 24 });
const RUN_REPLY = encodeFrame(
  RPC_CHANNEL,
  FrameKind.Data,
  encoder.encode(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { address: "t1", name: NAME } })),
);

/** A link past the framed hello. */
async function framedLink(): Promise<{ readonly core: FakeCore; readonly link: Link }> {
  const core = new FakeCore();
  const link = attachAfterRun(core);
  link.onData(() => undefined);
  await link.send(HELLO);
  await core.reply(HELLO_REPLY);
  return { core, link };
}

/** That link, with a run sent and the attach behind it held for the run's answer. */
async function heldAttach(): Promise<{ readonly core: FakeCore; readonly link: Link }> {
  const { core, link } = await framedLink();
  await link.send(new Uint8Array([...RUN, ...ATTACH]));
  return { core, link };
}

const methodOf = (frame: Frame): string =>
  frame.channel === RPC_CHANNEL ? String(JSON.parse(decoder.decode(frame.payload)).method) : `channel ${frame.channel}`;

describe("an attach held for its run goes to the core between frames, never inside one", () => {
  const cases = [
    ["a stream frame passed on as it comes", encodeFrame(7, FrameKind.Data, new Uint8Array(100)), "channel 7"],
    [
      "a request frame read whole first",
      rpc(3, "terminal.keys", { terminal: "t9", text: "a".repeat(100) }),
      "terminal.keys",
    ],
  ] as const;
  for (const [what, frame, middle] of cases) {
    for (const cut of [4, 50]) {
      test(`${what}, cut ${cut} bytes in, when the run's answer lands`, async () => {
        const { core, link } = await heldAttach();
        await link.send(frame.subarray(0, cut));
        await core.reply(RUN_REPLY);
        await link.send(frame.subarray(cut));
        expect(core.frames().map(methodOf)).toEqual(["terminal.run", middle, "terminal.attach"]);
      });
    }
  }

  test("on a frame boundary, the run's answer sends the attach at once", async () => {
    const { core } = await heldAttach();
    expect(core.frames().map(methodOf)).toEqual(["terminal.run"]);
    await core.reply(RUN_REPLY);
    expect(core.frames().map(methodOf)).toEqual(["terminal.run", "terminal.attach"]);
  });
});

/** The core's answer to request `id`: a result or an error. */
const answer = (id: number, body: object): Uint8Array =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify({ jsonrpc: "2.0", id, ...body })));

describe("a removal sent right behind the kill of its terminal (#1271)", () => {
  const KILL = rpc(4, "terminal.kill", { terminal: "t1" });
  const RM = rpc(5, "terminal.rm", { terminal: "t1" });
  const outcomes = [
    ["finished", { result: { address: "t1", state: "finished" } }],
    ["refused", { error: { code: -32000, message: "busy", data: { kind: "busy" } } }],
  ] as const;
  for (const [what, body] of outcomes) {
    test(`waits for the kill's answer and then goes to the core (kill ${what})`, async () => {
      const { core, link } = await framedLink();
      await link.send(new Uint8Array([...KILL, ...RM]));
      expect(core.frames().map(methodOf)).toEqual(["terminal.kill"]);
      await core.reply(answer(4, body));
      expect(core.frames().map(methodOf)).toEqual(["terminal.kill", "terminal.rm"]);
    });
  }

  test("another terminal's removal, and an attach to the one being killed, pass at once", async () => {
    const { core, link } = await framedLink();
    const other = rpc(6, "terminal.rm", { terminal: "t2" });
    const attach = rpc(7, "terminal.attach", { terminal: "t1", cols: 80, rows: 24 });
    await link.send(new Uint8Array([...KILL, ...other, ...attach]));
    expect(core.frames().map(methodOf)).toEqual(["terminal.kill", "terminal.rm", "terminal.attach"]);
  });
});

/** A link past the framed hello whose runs get one fixed token, and the runs it saw start. */
async function tokenedLink() {
  const core = new FakeCore();
  const started: RunStarted[] = [];
  const link = attachAfterRun(
    core,
    runTokens(
      (run) => started.push(run),
      () => "token-of-twenty-two-ch",
    ),
  );
  link.onData(() => undefined);
  await link.send(HELLO);
  await core.reply(HELLO_REPLY);
  return { core, link, started };
}
const envOf = (frame: Frame | undefined): unknown =>
  frame === undefined ? undefined : JSON.parse(decoder.decode(frame.payload)).params.env;

describe("with OSC 7577 tokens", () => {
  test("a run whose header arrives split passes on at once, unchanged and without a token", async () => {
    const { core, link, started } = await tokenedLink();
    await link.send(RUN.subarray(0, 4));
    expect(core.sentBytes).toBe(HELLO.byteLength + 4);
    await link.send(RUN.subarray(4));
    expect(envOf(core.frames()[0])).toBeUndefined();
    await core.reply(RUN_REPLY);
    expect(started).toEqual([]);
  });

  for (const cut of [undefined, 30]) {
    test(`a run reaches the core with its token, ${cut === undefined ? "in one record" : `cut ${cut} bytes in`}, and its attach still waits for it`, async () => {
      const { core, link, started } = await tokenedLink();
      const both = new Uint8Array([...RUN, ...ATTACH]);
      if (cut === undefined) await link.send(both);
      else {
        await link.send(both.subarray(0, cut));
        await link.send(both.subarray(cut));
      }
      expect(core.frames().map(methodOf)).toEqual(["terminal.run"]);
      expect(envOf(core.frames()[0])).toEqual({ [TOKEN_VAR]: "token-of-twenty-two-ch" });
      await core.reply(RUN_REPLY);
      expect(core.frames().map(methodOf)).toEqual(["terminal.run", "terminal.attach"]);
      expect(started).toEqual([{ address: "t1", token: "token-of-twenty-two-ch", name: NAME, env: {} }]);
    });
  }

  test("other requests and stream frames pass unchanged", async () => {
    const { core, link } = await tokenedLink();
    const keys = rpc(3, "terminal.keys", { terminal: "t9", keys: ["enter"] });
    const stream = encodeFrame(7, FrameKind.Data, new Uint8Array([1, 2, 3]));
    await link.send(new Uint8Array([...keys, ...stream]));
    const all = new Uint8Array(core.sentBytes);
    let at = 0;
    for (const chunk of core.sent) {
      all.set(chunk, at);
      at += chunk.byteLength;
    }
    expect(all.subarray(HELLO.byteLength)).toEqual(new Uint8Array([...keys, ...stream]));
  });
});

describe("a frame hc would not read", () => {
  test("a header longer than any frame is passed on with what follows, not buffered, so hc fails the stream", async () => {
    const core = new FakeCore();
    const link = attachAfterRun(core);
    link.onData(() => undefined);
    await link.send(HELLO);
    await core.reply(HELLO_REPLY);
    const header = new Uint8Array(9);
    new DataView(header.buffer).setUint32(5, 0xfffffff0, true);
    const before = core.sentBytes;
    await link.send(header);
    await link.send(new Uint8Array(1024 * 1024));
    expect(core.sentBytes - before).toBe(header.byteLength + 1024 * 1024);
  });
});

describe("a request frame in many records", () => {
  test("is joined once: the bytes copied grow with the frame, not with frame size times records (#481)", async () => {
    const { core, link } = await heldAttach();
    const frame = rpc(3, "terminal.keys", { terminal: "t9", text: "a".repeat(1024 * 1024) });
    const records = 1024;
    const step = Math.ceil(frame.byteLength / records);
    const copies = spyOn(Uint8Array.prototype, "set");
    let copied = 0;
    try {
      for (let at = 0; at < frame.byteLength; at += step) {
        // oxlint-disable-next-line no-await-in-loop -- records arrive one after another
        await link.send(frame.subarray(at, at + step));
      }
      copied = copies.mock.calls.reduce((sum, [source]) => sum + source.length, 0);
    } finally {
      copies.mockRestore();
    }
    expect(copied).toBeLessThanOrEqual(2 * frame.byteLength);
    expect(core.frames().map(methodOf)).toEqual(["terminal.run", "terminal.keys"]);
  });
});
