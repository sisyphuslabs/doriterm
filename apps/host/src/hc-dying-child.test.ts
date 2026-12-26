import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HcPipe } from "./hc-pipe.ts";
import { spawnHcLink } from "./mesh/hc-machines.ts";

const dir = mkdtempSync(join(tmpdir(), "dh-dying-child-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = (name: string, line: string): string => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\nexec ${line}\n`, { mode: 0o755 });
  return path;
};
/** An hc connect whose core reads nothing, and one whose core answers each write with its own bytes. */
const DEAF = script("deaf", "sleep 60");
const ECHO = script("echo", "cat");

interface Line {
  readonly pid: number;
  /** Whether the line took the bytes; a host's own line says nothing and closes. */
  readonly send: (bytes: Uint8Array) => Promise<void> | void;
  readonly close: () => void;
  readonly closed: Promise<void>;
  readonly isClosed: () => boolean;
  /** The next bytes that arrive. */
  readonly next: () => Promise<string>;
}

function lineOver(link: ReturnType<typeof spawnHcLink> | HcPipe): Line {
  let over = false;
  let heard = Promise.withResolvers<string>();
  link.onData((bytes: Uint8Array) => heard.resolve(new TextDecoder().decode(bytes)));
  const closed = new Promise<void>((resolve) => link.onClose(() => resolve())).then(() => void (over = true));
  return {
    pid: link.pid,
    send: (bytes) => link.send(bytes),
    close: () => link.close(),
    closed,
    isClosed: () => over,
    next: async () => {
      const text = await heard.promise;
      heard = Promise.withResolvers<string>();
      return text;
    },
  };
}

const hostLine = (hc: string): Line => lineOver(spawnHcLink({ hc }));
const clientPipe = (hc: string): Line => lineOver(new HcPipe({ hc, log: () => undefined }));

/** Ends the child before this process can have read that it is gone, as a core that dies between two pastes does. */
function die(pid: number): void {
  process.kill(pid, "SIGKILL");
  Bun.sleepSync(20);
}

/** What reached the process as an error nobody took, which ends a host, while `run` ran. */
async function escaping(run: () => Promise<void>): Promise<readonly unknown[]> {
  const escaped: unknown[] = [];
  const onEscape = (reason: unknown): void => void escaped.push(reason);
  process.on("unhandledRejection", onEscape);
  try {
    await run();
    await new Promise((resolve) => setImmediate(resolve));
  } catch (error) {
    escaped.push(error);
  } finally {
    process.off("unhandledRejection", onEscape);
  }
  return escaped;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
/**
 * The stream keeps 100 bytes back and hands 200,000 over at once; 3,000,000 still wait when the line closes. A client's
 * pipe has one case: it always waited for its small writes and for one still waiting as it closes, so those two passed
 * before #5194 as well.
 */
const CASES = [
  ["a small write to a host's own line", hostLine, 100, false],
  ["a large write to a host's own line", hostLine, 200_000, false],
  ["the close of a host's own line while a large write is still waiting", hostLine, 3_000_000, true],
  ["a large write to a client's pipe", clientPipe, 200_000, false],
] as const;

describe.skipIf(process.platform === "win32")("a core ends", () => {
  test.each(CASES)("during %s: only that connection closes, another stays open", async (_case, open, size, closing) => {
    const dying = open(DEAF);
    // Another connection is a child of its own and shares only this process with the dying one, so a second real core would
    // show nothing more; dying-core.hc.test.ts has the real one.
    const other = open(ECHO);
    await other.send(bytes("before"));
    expect(await other.next()).toBe("before");

    const escaped = await escaping(async () => {
      if (!closing) die(dying.pid);
      // A client's pipe says that its write failed; a host's own line closes.
      const sent = Promise.resolve(dying.send(new Uint8Array(size))).catch(() => undefined);
      if (closing) {
        dying.close();
        die(dying.pid);
      }
      await Promise.all([sent, dying.closed]);
    });
    expect(escaped).toEqual([]);

    expect(other.isClosed()).toBe(false);
    await other.send(bytes("after"));
    expect(await other.next()).toBe("after");
    other.close();
    await other.closed;
  });
});

test.skipIf(process.platform === "win32")(
  "a write that a client's pipe could not make is reported, not taken for sent",
  async () => {
    const pipe = new HcPipe({ hc: DEAF, log: () => undefined });
    pipe.onData(() => undefined);
    const closed = new Promise<void>((resolve) => pipe.onClose(resolve));
    die(pipe.pid);
    await expect(pipe.send(new Uint8Array(200_000))).rejects.toThrow("EPIPE");
    await closed;
  },
);
