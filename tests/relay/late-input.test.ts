import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { generateX25519, rawStaticKey, secureLink } from "@doriface/crypto";
import {
  encodeInputMark,
  FrameKind,
  HOST_CLOCK_DOC,
  type HostClock,
  INPUT_LATE_MS,
  type MachineView,
  type InputMark,
  RPC_CHANNEL,
} from "@doriface/protocol";
import { connectRelayClient } from "@doriface/relay-client";
import { ByteReader } from "../../apps/host/src/testing/byte-reader.ts";
import { createHcSession, HELLO, type HcSession } from "../../apps/host/src/testing/hc-session.ts";
import { input, parseFrame, rpc } from "./support/hc-frames.ts";
import { seedDevices } from "./support/mesh/devices.ts";
import { HYBRID } from "./support/mesh/dial.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import type { Tap } from "./support/mesh/tap.ts";

const decoder = new TextDecoder();
const KEY = { paste: false, breaks: false, behindPaste: false, behindUpload: false };
const PASTE = { ...KEY, paste: true };

/** A page that marks what is typed in it, on a line that can be paused between it and its first computer. */
async function openPage(mesh: Mesh) {
  const relay = mesh.relay;
  if (relay === undefined) throw new Error("this scenario needs the local relay");
  const first = mesh.host("a");
  const key = generateX25519();
  seedDevices(first, [{ key: key.publicKey, name: "page" }]);
  const own: Tap = relay.tapFor();
  const session = await secureLink(await connectRelayClient({ relayUrl: own.url, hostId: first.hostId }), {
    role: "initiator",
    hostId: first.hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: identityOf(first).noise.publicKey,
    suite: HYBRID,
  });
  const reader = new ByteReader();
  session.onData((bytes) => reader.push(bytes));
  session.onClose(() => reader.end());
  void session.send(HELLO);
  await reader.line();

  const waiting = new Map<number, (message: { readonly result: unknown; readonly error?: unknown }) => void>();
  const ends = new Map<number, PromiseWithResolvers<string>>();
  /** The end of a terminal's stream, as the page is told it. */
  const end = (channel: number): PromiseWithResolvers<string> => {
    const known = ends.get(channel) ?? Promise.withResolvers<string>();
    ends.set(channel, known);
    return known;
  };
  const pump = async (): Promise<void> => {
    const { channel, kind, payload } = parseFrame(await reader.frame());
    if (channel === RPC_CHANNEL) {
      const message = JSON.parse(decoder.decode(payload));
      waiting.get(message.id)?.(message);
    } else if (kind === FrameKind.Close) {
      end(channel).resolve(decoder.decode(payload));
    }
    return pump();
  };
  const pumped = pump().catch((ended: unknown) => ended);
  let calls = 0;
  const call = async (method: string, params: Readonly<Record<string, unknown>>) => {
    calls += 1;
    const { promise, resolve } = Promise.withResolvers<{ readonly result: unknown; readonly error?: unknown }>();
    waiting.set(calls, resolve);
    void session.send(rpc(calls, method, params));
    const { result, error } = await promise;
    if (error !== undefined) throw new Error(`${method}: ${JSON.stringify(error)}`);
    return JSON.parse(JSON.stringify(result));
  };

  return {
    own,
    call,
    ended: (channel: number): Promise<string> => end(channel).promise,
    /** Input as a page from before the marks sends it. */
    unmarked: (channel: number, text: string): void => void session.send(input(channel, text)),
    /** A shell on this machine (this page's first one without `on`), and what types into it. */
    async shell(on?: string) {
      const at = on === undefined ? {} : { on };
      const { address } = await call("terminal.run", { ...at, argv: ["sh"], cols: 80, rows: 24 });
      const asked = performance.now();
      const clock: HostClock = (await call("doc.get", { ...at, name: HOST_CLOCK_DOC })).value;
      const ahead = clock.now - asked;
      const attach = async (): Promise<number> =>
        (await call("terminal.attach", { terminal: address, cols: 80, rows: 24 })).channel;
      let n = 0;
      const send = (channel: number, text: string, mark: Partial<InputMark> = {}): void => {
        const sent = { ...KEY, ...mark, core: clock.core, n, at: performance.now() + ahead };
        n += 1;
        void session.send(Buffer.concat([encodeInputMark(channel, sent), input(channel, text)]));
      };
      return {
        clock,
        attach,
        send,
        type: (channel: number, text: string) => [...text].map((char) => send(channel, char)),
      };
    },
    async close(): Promise<void> {
      session.close();
      await pumped;
      own.stop();
    },
  };
}

scenario("input typed into a silent line (#5286)", ["join", "sync"], () => {
  const scratch = mkdtempSync(join(tmpdir(), "late-input-"));
  let mesh: Mesh;
  let page: Awaited<ReturnType<typeof openPage>>;
  let behind: string;

  beforeAll(async () => {
    mesh = await startMesh({ names: ["a", "b"] });
    await mesh.join("a", "b");
    await untilFullMesh(mesh, ["a", "b"]);
    page = await openPage(mesh);
    behind = (await page.call("machine.list", {})).machines[0].name;
  }, 240_000);
  afterAll(async () => {
    await page?.close();
    const receipt = await mesh.dispose();
    rmSync(scratch, { recursive: true, force: true });
    expect([receipt.alive, receipt.listening]).toEqual([[], []]);
  }, TEARDOWN_MS);

  /** Waits until this computer, whose clock both hosts read, has run on by `seconds`: the silence, not a guess at it. */
  const silence = (seconds: number): Promise<void> => {
    const since = uptime();
    return mesh.until(`${seconds} s of silence`, () => uptime() - since >= seconds, (seconds + 5) * 1000);
  };

  /** The line that goes silent: every terminal but `near` is on the last computer, and the page on the first. */
  const lines = [
    ["between the two computers", () => mesh.host("a").tap?.pause(mesh.host("b").hostId)],
    ["between the page and its first computer", () => page.own.pause(mesh.host("a").hostId)],
  ] as const;
  for (const [where, pause] of lines) {
    describe(where, () => {
      let afterShort: readonly string[];
      let ends: readonly string[];
      let afterLong: readonly string[];
      let firstLate: number;

      beforeAll(async () => {
        const ran = join(scratch, crypto.randomUUID());
        const line = (word: string): string => `echo ${word} >> ${ran}`;
        const words = (): string[] => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []);
        const keys = await page.shell(behind);
        const pasted = await page.shell(behind);
        const script = await page.shell(behind);
        const near = await page.shell();
        expect(near.clock.core).not.toBe(keys.clock.core);
        const [k, p, s, a] = [await keys.attach(), await pasted.attach(), await script.attach(), await near.attach()];

        const goOn = pause();
        const twoLines = `${line("far-1")}\r${line("far-2")}\r`;
        keys.type(k, twoLines);
        near.type(a, `${line("near-1")}\r${line("near-2")}\r`);
        await silence(3);
        goOn?.();
        await mesh.until("what was typed into the short silence ran", () => words().length >= 4);
        afterShort = words();

        const goOnLate = pause();
        firstLate = twoLines.length;
        keys.type(k, `${line("late-keys")}\r`);
        pasted.send(p, line("late-enter"), PASTE);
        pasted.send(p, "\r", { behindPaste: true });
        script.send(s, `${line("late-paste")}\n`, { ...PASTE, breaks: true });
        // Two steps of that clock more than input may wait.
        await silence(INPUT_LATE_MS / 1000 + 2);
        goOnLate?.();
        ends = await Promise.all([k, p, s].map((channel) => page.ended(channel)));

        near.type(a, `${line("near-again")}\r`);
        const again = async (shell: typeof keys, word: string): Promise<void> => {
          shell.type(await shell.attach(), `\u0003${line(word)}\r`);
        };
        await Promise.all([again(keys, "keys"), again(pasted, "pasted"), again(script, "script")]);
        const typed = ["near-again", "keys", "pasted", "script"];
        await mesh.until("what was typed after the silence ran", () => typed.every((word) => words().includes(word)));
        afterLong = words().slice(afterShort.length);
      }, 120_000);

      test("what is typed into a short silence runs once and in order, in a terminal on either computer", () => {
        expect(afterShort.filter((word) => word.startsWith("far"))).toEqual(["far-1", "far-2"]);
        expect(afterShort.filter((word) => word.startsWith("near"))).toEqual(["near-1", "near-2"]);
      });

      test("after more than 10 s neither the keys, the Enter behind a paste nor the pasted line runs", () => {
        expect(ends).toEqual([firstLate, 1, 0].map((from) => `{"reason":"late_input","from":${from}}`));
        expect(afterLong.toSorted()).toEqual(["keys", "near-again", "pasted", "script"]);
      });
    });
  }

  describe("between the two computers, long enough for the first to open a new line", () => {
    let dialsMeanwhile: number;
    let ran: readonly string[];

    beforeAll(async () => {
      const file = join(scratch, "replaced");
      const line = (word: string): string => `echo ${word} >> ${file}\r`;
      const words = (): string[] => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
      const marked = await page.shell(behind);
      const plain = await page.shell(behind);
      const [m, p] = [await marked.attach(), await plain.attach()];
      const { tap } = mesh.host("a");
      const dials = (): number => tap?.dials().filter((id) => id === mesh.host("b").hostId).length ?? 0;

      const before = dials();
      const goOn = tap?.pause(mesh.host("b").hostId);
      marked.type(m, line("late"));
      page.unmarked(p, line("late-without-a-mark"));
      await silence(63);
      dialsMeanwhile = dials() - before;
      goOn?.();
      // What has no mark still runs: the old line delivers what was sent into it, though a new one has replaced it.
      await mesh.until("the old line delivered", () => words().length > 0);
      marked.type(await marked.attach(), `\u0003${line("anew")}`);
      await mesh.until("what was typed on the new line ran", () => words().includes("anew"));
      ran = words();
    }, 120_000);

    test("the late input arrives on the old line and is refused there too", () => {
      expect(dialsMeanwhile).toBeGreaterThan(0);
      expect(ran).toEqual(["late-without-a-mark", "anew"]);
    });
  });

  describe("between the two computers, for a machine added by hand on the last one", () => {
    let machine: HcSession;
    let ran: readonly string[];
    let end: string;

    beforeAll(async () => {
      const file = join(scratch, "by-hand");
      const line = (word: string): string => `echo ${word} >> ${file}\r`;
      const words = (): string[] => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
      // A core with no host of ours before it, reached by a command as one over ssh is.
      machine = createHcSession("by-hand");
      const via = join(scratch, "via");
      const env = ["HC_SESSION", "HC_SOCKET", "XDG_STATE_HOME", "XDG_RUNTIME_DIR"]
        .map((name) => `export ${name}='${machine.env[name] ?? ""}'`)
        .join("\n");
      writeFileSync(via, `#!/bin/sh\n${env}\nexec '${machine.hc}' connect --session '${machine.name}'\n`, {
        mode: 0o755,
      });
      await (await mesh.core("b")).call("machine.add", { name: "by-hand", via, session: machine.name });
      const listed = async (): Promise<boolean> =>
        (await page.call("machine.list", {})).machines.some(
          ({ name, state }: MachineView) => name === "by-hand" && state === "connected",
        );
      await mesh.until("the first computer lists the machine added on the second", listed, 90_000);

      const shell = await page.shell("by-hand");
      const channel = await shell.attach();
      shell.type(channel, line("in-time"));
      await mesh.until("what was typed in time ran", () => words().length === 1);
      const goOn = mesh.host("a").tap?.pause(mesh.host("b").hostId);
      shell.type(channel, line("late"));
      await silence(INPUT_LATE_MS / 1000 + 2);
      goOn?.();
      end = await page.ended(channel);
      shell.type(await shell.attach(), `\u0003${line("anew")}`);
      await mesh.until("what was typed after the silence ran", () => words().includes("anew"));
      ran = words();
    }, 180_000);
    afterAll(async () => {
      // First off the list that would dial it, or its core is started again.
      await (await mesh.core("b")).call("machine.rm", { machine: "by-hand" });
      await machine.dispose();
    });

    test("the last computer with a host refuses it", () => {
      expect(end).toBe(
        `{"reason":"late_input","from":${"echo in-time >> \r".length + join(scratch, "by-hand").length}}`,
      );
      expect(ran).toEqual(["in-time", "anew"]);
    });
  });
});
