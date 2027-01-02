import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlIsLive, controlSocketPath, requestControl } from "./control.ts";
import { HostUnreached, noHostReason } from "./host-unreached.ts";

let dir: string;
const ends: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-unreached-"));
});
afterEach(() => {
  for (const end of ends.splice(0).toReversed()) end();
  rmSync(dir, { recursive: true, force: true });
});

const asked = (): Promise<unknown> => requestControl(dir, { op: "mesh-status" }).catch((error: unknown) => error);

/** A process of this user that listens on the state dir's socket; `then` is what it does once it does. */
async function listening(then: string): Promise<Bun.Subprocess> {
  const body = `const s = require("node:net").createServer((c) => c.end()); s.listen({ path: process.argv[1], backlog: 1 }, () => { require("node:fs").writeSync(1, "up"); ${then} });`;
  const child = Bun.spawn([process.execPath, "-e", body, controlSocketPath(dir)], {
    stdout: "pipe",
    stderr: "inherit",
  });
  ends.push(() => child.kill("SIGKILL"));
  await child.stdout.getReader().read();
  return child;
}

/** Opens connections nobody accepts until the kernel takes no more. */
async function fillQueue(): Promise<void> {
  const held: Socket[] = [];
  ends.push(() => held.forEach((socket) => socket.destroy()));
  for (let tries = 0; tries < 5_000; tries += 1) {
    const socket = connect(controlSocketPath(dir));
    held.push(socket);
    // oxlint-disable-next-line no-await-in-loop -- one after another, until the first that is not taken
    const code = await new Promise<string>((resolve) => {
      socket.once("connect", () => resolve("taken"));
      socket.once("error", (error) => resolve(String(Reflect.get(error, "code"))));
    });
    if (code === "EAGAIN") return;
    if (code !== "taken") throw new Error(`filling the queue ended with ${code}`);
  }
  throw new Error("the queue was never full");
}

describe.skipIf(process.platform === "win32")("a request that no host answers (#5729)", () => {
  test("without a socket, and with one that a host left behind, no host runs, and the reason says which", async () => {
    expect(await asked()).toBeUndefined();
    expect(noHostReason(dir)).toBe("it has no host.sock");
    const host = await listening("");
    host.kill("SIGKILL");
    await host.exited;
    expect(await asked()).toBeUndefined();
    expect(noHostReason(dir)).toBe("nobody answers on its host.sock");
    expect(await controlIsLive(dir)).toBe(false);
  });

  // Only Linux tells a full queue from a socket nobody listens on.
  test.skipIf(process.platform !== "linux")(
    "a host with more callers waiting than fit is running, and too busy",
    async () => {
      await listening("Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);");
      await fillQueue();
      const error = await asked();
      expect(error).toBeInstanceOf(HostUnreached);
      expect(String(error)).toContain("running but too busy");
      expect(await controlIsLive(dir)).toBe(true);
    },
  );

  // Root may open any socket.
  test.skipIf(process.getuid?.() === 0)("a socket that cannot be opened says nothing about the host", async () => {
    await listening("");
    chmodSync(controlSocketPath(dir), 0);
    expect(await asked()).toBeInstanceOf(HostUnreached);
    const live = await controlIsLive(dir).catch((error: unknown) => error);
    expect(live).toBeInstanceOf(HostUnreached);
    expect(String(live)).toContain("could not be reached (EACCES)");
  });

  test("a state dir whose path is too long for a socket has no host", async () => {
    expect(await controlIsLive(join(dir, "d".repeat(200)))).toBe(false);
  });

  test("a host that closes the connection without an answer may have stopped", async () => {
    await listening("");
    const error = await asked();
    expect(error).toBeInstanceOf(HostUnreached);
    expect(String(error)).toContain("closed the connection without an answer");
  });
});
