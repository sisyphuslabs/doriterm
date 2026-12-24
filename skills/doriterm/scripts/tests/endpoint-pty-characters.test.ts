// A PTY hands output and input over in blocks that know nothing of characters.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { servePty } from "../endpoint/pty/server.ts";
import { startSession } from "../endpoint/pty/session.ts";
import { COMMAND_STATES } from "../endpoint/pty/lifecycle.ts";
import { fakeSpawner, virtualClock } from "./support/pty-fakes.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const start = () => {
  const time = virtualClock();
  const fake = fakeSpawner();
  const session = startSession({
    handleId: "s1",
    argv: ["prog"],
    size: { cols: 80, rows: 24 },
    spawner: fake.spawner,
    clock: time.clock,
  });
  return { time, fake, session };
};

describe("a character cut between two blocks", () => {
  test.each(["é", "한", "😀"])(
    "%s is shown once, whole, to a reader that follows",
    async (char) => {
      const { fake, session } = start();
      const bytes = encode(`a${char}b`);
      const seen: string[] = [];
      let lastSeq = 0;
      for (const byte of bytes) {
        fake.emit(Uint8Array.of(byte));
        const frame = await session.frame({ lastSeq, until: COMMAND_STATES });
        seen.push(frame.output);
        lastSeq = frame.lastSeq;
      }

      expect(seen.join("")).toBe(`a${char}b`);
      expect(lastSeq).toBe(bytes.length);
    },
  );

  test("its first bytes do not wake a reader; its last one does", async () => {
    const { time, fake, session } = start();
    const [first = 0, ...rest] = encode("한");
    const armed = time.waits();
    const pending = session.frame({ yieldMs: 10_000 });
    await armed;
    const armedAgain = time.waits();
    fake.emit(Uint8Array.of(first));
    await armedAgain;
    fake.emit(Uint8Array.from(rest));

    expect(await pending).toMatchObject({ output: "한", lastSeq: 3 });
  });

  test("one whose rest never comes is shown when the program goes quiet", async () => {
    const { time, fake, session } = start();
    fake.emit(Uint8Array.of(0x61, 0xe9));
    const before = await session.frame({ lastSeq: 0 });
    time.advance(1_000);
    const quiet = await session.frame({ lastSeq: before.lastSeq });
    fake.emit("b");
    const after = await session.frame({ lastSeq: quiet.lastSeq });

    expect([before.output, quiet.output, after.output]).toEqual(["a", "\uFFFD", "b"]);
  });

  test("typed text cut between two reads of the socket reaches the program whole", async () => {
    const { fake, session } = start();
    fake.echoWrites();
    const roots = { state: join(scratchDir(), "state"), sockets: socketDir() };
    const server = servePty(roots, "s1", session);
    const replies: (() => void)[] = [];
    const reply = () => new Promise<void>((resolve) => void replies.push(resolve));
    const look = encode(`${JSON.stringify({ kind: "frame", until: COMMAND_STATES })}\n`);
    const typed = encode(`${JSON.stringify({ kind: "write", data: "한글" })}\n`);
    const cut = typed.indexOf(0xed) + 1;
    const [looked, wrote] = [reply(), reply()];
    const client = await Bun.connect({
      unix: server.socketPath,
      socket: { data: () => replies.shift()?.() },
    });

    // The answer to the first line says the bytes behind it were read too.
    client.write(Buffer.concat([look, typed.subarray(0, cut)]));
    await looked;
    client.write(typed.subarray(cut));
    await wrote;
    client.end();
    fake.closeOutput();
    fake.exit({ exitCode: 0, signal: null });
    await server.closed;

    expect(Buffer.concat(fake.writes).toString()).toBe("한글");
  });
});
