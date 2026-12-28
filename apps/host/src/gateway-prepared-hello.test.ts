import { CloseCode, generateX25519 } from "@doriface/crypto";
import { encodeFrame, encodeInputMark, FrameKind, INPUT_LATE_MS } from "@doriface/protocol";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import type { AuditRecord } from "./audit/audit-tap.ts";
import { PreparedHello } from "./e2ee/prepared-hello.ts";
import type { ChildLink } from "./gateway.ts";
import type { DataHandler } from "./link.ts";
import { settle } from "./mesh/testing/fake-clock.ts";
import { CLIENT, dial, gatewayOn } from "./testing/gateway-harness.ts";
import { machine } from "./testing/mesh-history.ts";
import { rpcFrame } from "./testing/hc-session.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");
const CORE = "0123456789abcdef0123456789abcdef";
const answerOf = (version: string): string =>
  `{"id":0,"jsonrpc":"2.0","result":{"core":{"id":"${CORE}","name":"mac"},"framed":true,"generation":1,"version":"${version}"}}\n`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-early-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A gateway that was told `prepared` by its core, whose sessions the core answers with `answer`. */
function rig(
  prepared: string,
  answer: string,
  round?: { readonly running: boolean; readonly over: () => Promise<void> },
) {
  const [founder, member] = [machine("founder"), machine("member")];
  const preparedHello = new PreparedHello();
  preparedHello.watch({
    send: () => undefined,
    onData: (listener) => {
      listener(encoder.encode(prepared));
      return () => false;
    },
    onClose: () => () => false,
    close: () => undefined,
  });
  const core: string[] = [];
  let thinks = Promise.resolve();
  /** The core takes until then for its answer. */
  const slow = (until: Promise<void>): void => void (thinks = until);
  const records: AuditRecord[] = [];
  const openPipe = (): ChildLink => {
    let say: DataHandler | undefined;
    return {
      exited: new Promise(() => undefined),
      send: async (bytes) => {
        core.push(latin1(bytes));
        // As a process does: never within the call that sent the line.
        if (core.length === 1) void thinks.then(() => say?.(encoder.encode(answer)));
      },
      onData: (handler) => (say = handler),
      onClose: () => undefined,
      close: () => undefined,
    };
  };
  const audit = { append: (record: AuditRecord) => void records.push(record) };
  const place = { platform: process.platform, home: dir, cwd: dir };
  const ownState = { dirs: [join(dir, "state")], place };
  const setup = gatewayOn(founder, member, { dir, openPipe, preparedHello, audit, round, ownState });
  const phone = generateX25519();
  setup.devices.add(phone.publicKey, "phone");
  const answers = spyOn(preparedHello, "answer");
  return {
    core,
    records,
    slow,
    answered: () => answers.mock.calls.length,
    asPhone: () => dial(setup, phone, founder, CLIENT),
    asMember: () => dial(setup, member.identity.noise, founder, CLIENT),
  };
}

/** A key pressed `ago` ms before it arrives, with its mark. */
const key = (text: string, ago: number, n: number): Uint8Array => {
  const mark = {
    core: CORE,
    at: uptime() * 1000 - ago,
    n,
    paste: false,
    breaks: false,
    behindPaste: false,
    behindUpload: false,
  };
  return Buffer.concat([encodeInputMark(5, mark), encodeFrame(5, FrameKind.Data, encoder.encode(text))]);
};

describe("a session opened with a first message the host has answered itself (#1271)", () => {
  test("a key that comes too late is refused there as on any other session", async () => {
    const { core, asPhone } = rig(answerOf("1"), answerOf("1"));
    const session = await asPhone();
    await settle();
    session.client.send(key("a", 0, 1));
    session.client.send(key("b", INPUT_LATE_MS + 1_000, 2));
    await settle();
    const typed = latin1(encodeFrame(5, FrameKind.Data, encoder.encode("a")));
    expect(core.join("")).toBe(CLIENT + typed + latin1(encodeFrame(5, FrameKind.Close)));
    const received = decoder.decode(Buffer.concat(session.received));
    expect(received.split("\n")[0]).toBe(answerOf("1").trim());
    expect(received).toContain('"reason":"late_input"');
    expect(received.match(/"version"/g)).toHaveLength(1);
  });

  test.each([
    ["answered by the host ahead of the core", answerOf("1"), 1],
    ["that waits for the core", "", 0],
  ])(
    "on a machine's session %s, a file command for this host's own state reaches no core",
    async (_, prepared, early) => {
      const { answered, core, asMember } = rig(prepared, answerOf("1"));
      const machines = await asMember();
      await settle();
      expect(answered()).toBe(1);
      expect(machines.received.length).toBeGreaterThanOrEqual(early);
      machines.client.send(rpcFrame(1, "file.read", { path: join(dir, "state", "host-keys.json") }));
      await settle();
      expect(core.join("")).toBe(CLIENT);
      expect(decoder.decode(Buffer.concat(machines.received))).toContain("that path is the host's private state");
      const notes = rpcFrame(2, "file.read", { path: join(dir, "notes.txt") });
      machines.client.send(notes);
      await settle();
      expect(core.join("")).toBe(CLIENT + latin1(notes));
    },
  );

  test("the owner's own device reads this host's state as the owner may", async () => {
    const { core, asPhone } = rig(answerOf("1"), answerOf("1"));
    const { client } = await asPhone();
    await settle();
    const own = rpcFrame(1, "file.read", { path: join(dir, "state", "host-keys.json") });
    client.send(own);
    await settle();
    expect(core.join("")).toBe(CLIENT + latin1(own));
  });

  test("a call dropped because the core changed reached neither the core nor the log of calls", async () => {
    const { core, records, slow, asPhone } = rig(answerOf("1"), answerOf("2"));
    const called = Promise.withResolvers<void>();
    slow(called.promise);
    const session = await asPhone();
    session.client.send(rpcFrame(1, "terminal.run", { argv: ["true"], cols: 80, rows: 24 }));
    await settle();
    called.resolve();
    await session.closed;
    expect([core, records, session.hostEnd.closeCode]).toEqual([[CLIENT], [], CloseCode.StaleHello]);
  });

  test("while a round of the mesh runs nobody is answered that way, a member after it is", async () => {
    let running: PromiseWithResolvers<void> | undefined = Promise.withResolvers();
    const over = running;
    const round = {
      get running() {
        return running !== undefined;
      },
      over: () => over.promise,
    };
    const { answered, asMember, asPhone } = rig(answerOf("1"), answerOf("1"), round);
    const waiting = asMember();
    await asPhone();
    await settle();
    expect(answered()).toBe(0);
    running = undefined;
    over.resolve();
    await waiting;
    await asMember();
    expect(answered()).toBe(1);
  });
});
