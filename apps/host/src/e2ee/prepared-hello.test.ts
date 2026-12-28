import type { SecureLink } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import type { DataHandler, Link } from "../link.ts";
import type { KillableLink } from "../mesh/hc-machines.ts";
import { FakeClock } from "../mesh/testing/fake-clock.ts";
import { comparedHello, PreparedHello } from "./prepared-hello.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HELLO = '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n';
const lineOf = (generation: number): string =>
  `{"id":0,"jsonrpc":"2.0","result":{"framed":true,"generation":${generation}}}\n`;
const A = lineOf(1);
const B = lineOf(2);

/** The host's own connection to its core. */
function connection() {
  const data = new Set<(bytes: Uint8Array) => void>();
  const closes = new Set<(error: Error | undefined) => void>();
  const link: KillableLink = {
    send: () => undefined,
    onData: (listener) => (data.add(listener), () => data.delete(listener)),
    onClose: (listener) => (closes.add(listener), () => closes.delete(listener)),
    close: () => undefined,
  };
  return {
    link,
    says: (text: string) => data.forEach((listener) => listener(encoder.encode(text))),
    ends: () => closes.forEach((listener) => listener(undefined)),
  };
}

/** A session that has not confirmed its keys: only `send` is ever called on it. */
function session(send: (text: string) => void = () => undefined) {
  const sent: string[] = [];
  const take = (bytes: Uint8Array): void => {
    send(decoder.decode(bytes));
    sent.push(decoder.decode(bytes));
  };
  return { link: { send: take } as unknown as SecureLink, sent };
}

function answered(prepared: PreparedHello): readonly string[] {
  const { link, sent } = session();
  prepared.answer(link);
  return sent;
}

describe("the host's own answer to a client's hello (#1271)", () => {
  test("is the first line of its connection to the core, whole, and nothing behind it", () => {
    const prepared = new PreparedHello();
    const core = connection();
    prepared.watch(core.link);
    core.says(A.slice(0, 20));
    expect(answered(prepared)).toEqual([]);
    core.says(`${A.slice(20)}frames\nmore`);
    core.says("and more\n");
    expect(answered(prepared)).toEqual([A]);
  });

  test("ends with that connection, and the next one brings the next core's", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    old.ends();
    expect(answered(prepared)).toEqual([]);
    prepared.watch(next.link);
    next.says(B);
    expect(answered(prepared)).toEqual([B]);
  });

  test("is not taken away by the end of an older connection that is noticed late", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    prepared.watch(next.link);
    next.says(B);
    old.ends();
    expect(answered(prepared)).toEqual([B]);
  });

  for (const line of ['{"id":0,"jsonrpc":"2.0","error":{"code":-32000,"message":"no"}}\n', "not JSON\n", "null\n"])
    test(`a refusal or something else is no answer: ${line.trim()}`, () => {
      const prepared = new PreparedHello();
      const core = connection();
      prepared.watch(core.link);
      core.says(line);
      expect(answered(prepared)).toEqual([]);
    });

  test("one that was wrong goes to nobody any more; a newer one stays", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    const first = session();
    prepared.answer(first.link);
    const sent = prepared.taken(first.link);
    expect(decoder.decode(sent)).toBe(A);
    expect(prepared.taken(first.link)).toBeUndefined();
    if (sent !== undefined) prepared.wrong(sent);
    expect(answered(prepared)).toEqual([]);
    prepared.watch(next.link);
    next.says(B);
    if (sent !== undefined) prepared.wrong(sent);
    expect(answered(prepared)).toEqual([B]);
  });

  test("a session that is gone is not taken for answered", () => {
    const prepared = new PreparedHello();
    const core = connection();
    prepared.watch(core.link);
    core.says(A);
    const gone = session(() => {
      throw new Error("closed");
    });
    prepared.answer(gone.link);
    expect(prepared.taken(gone.link)).toBeUndefined();
  });
});

/** An admitted client that was sent `A`, with the core behind it. */
function admitted(taken: () => Promise<void> = async () => undefined) {
  const clock = new FakeClock();
  const client: string[] = [];
  const core: string[] = [];
  const failed: string[] = [];
  const closes: (() => void)[] = [];
  let fromClient: DataHandler | undefined;
  const link: Link = {
    send: async (bytes) => void client.push(decoder.decode(bytes)),
    onData: (handler) => (fromClient = handler),
    onClose: (handler) => void closes.push(handler),
    close: () => undefined,
  };
  const compared = comparedHello(link, encoder.encode(A), (code, why) => void failed.push(`${code} ${why}`), clock);
  compared.onData((bytes) => {
    core.push(decoder.decode(bytes));
    return taken();
  });
  return {
    client,
    core,
    failed,
    clock,
    clientSends: (text: string) => Promise.resolve(fromClient?.(encoder.encode(text))),
    coreSends: (text: string) => compared.send(encoder.encode(text)),
    ends: () => closes.forEach((close) => close()),
  };
}

/** Whatever comes after the end reaches neither side, and it ends once. */
const over = async (it: ReturnType<typeof admitted>, failed: string[]): Promise<void> => {
  await it.clientSends("more");
  await it.coreSends(A);
  await it.coreSends("frame");
  await it.clock.advance(60_000);
  expect([it.core, it.client, it.failed]).toEqual([[HELLO], [], failed]);
};

describe("the comparison with the session's own answer (#1271)", () => {
  test("what the client sent behind its hello waits for it, in one piece with the hello or later, and keeps its order", async () => {
    const gate = Promise.withResolvers<void>();
    const it = admitted(() => gate.promise);
    void it.clientSends(`${HELLO}call-1,`);
    void it.clientSends("call-2");
    await it.coreSends(A.slice(0, 9));
    expect(it.core).toEqual([HELLO]);
    await it.coreSends(`${A.slice(9)}frame`);
    const third = it.clientSends("call-3");
    expect(it.core).toEqual([HELLO, "call-1,call-2"]);
    gate.resolve();
    await third;
    await it.clientSends("call-4");
    await it.coreSends("next");
    expect(it.core).toEqual([HELLO, "call-1,call-2", "call-3", "call-4"]);
    await it.clock.advance(60_000);
    expect([it.client, it.failed]).toEqual([["frame", "next"], []]);
  });

  test("with nothing held, later input goes to the core at once", async () => {
    const it = admitted();
    await it.clientSends(HELLO);
    await it.coreSends(A);
    void it.clientSends("call-1");
    expect(it.core).toEqual([HELLO, "call-1"]);
  });

  test("another answer ends the session, and the core never gets what was behind the hello", async () => {
    const it = admitted();
    await it.clientSends(`${HELLO}call`);
    await it.coreSends(`${B}frame`);
    await over(it, ["4415 the core changed"]);
  });

  test("a core that does not answer ends it after 10 s, with a code the client does not redial at once for", async () => {
    const it = admitted();
    await it.clientSends(`${HELLO}call`);
    await it.clock.advance(9_999);
    expect(it.failed).toEqual([]);
    await it.clock.advance(1);
    await over(it, ["1011 the core does not answer"]);
  });

  test("64 KB wait, one byte more ends it", async () => {
    const it = admitted();
    await it.clientSends(`${HELLO}${"x".repeat(40_000)}`);
    await it.clientSends("x".repeat(65_536 - 40_000));
    expect(it.failed).toEqual([]);
    await it.clientSends("x");
    await over(it, ["1011 too much before the core answered"]);
  });

  test("a client that goes before the core has answered leaves nothing for the core", async () => {
    const it = admitted();
    await it.clientSends(`${HELLO}call`);
    it.ends();
    await over(it, []);
  });
});
