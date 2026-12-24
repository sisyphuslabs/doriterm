import { HEADER_BYTES } from "@doriface/protocol";
import type { Subprocess } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "./testing/hc-session.ts";
import { stopCore } from "./testing/stop-core.ts";
import { openWsClient } from "./testing/ws-client.ts";

/**
 * Whether a write is under way as the core goes is luck, so many clients paste and the core is stopped many times. A host
 * that took no such failure ended within ten stops in 20 of 20 runs, in half of them within two.
 */
const STOPS = Array.from({ length: 12 }, (_, index) => index + 1);
const CLIENTS = 8;
const PASTE = "x".repeat(200_000);

const token = generateToken();
let hc: HcSession;
let stateDir: string;
let host: Subprocess<"ignore", "ignore", "pipe">;
let url: string;

beforeAll(async () => {
  hc = createHcSession("dying-core");
  stateDir = mkdtempSync(join(tmpdir(), "dh-dying-core-"));
  const listen = ["--listen", "127.0.0.1:0", "--no-relay"];
  const own = ["--session", hc.name, "--state-dir", stateDir];
  host = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), ...listen, ...own], {
    env: { ...hc.env, HC_BIN: hc.hc, DORIFACE_HOST_TOKEN: token },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const listening = Promise.withResolvers<string>();
  void (async () => {
    let log = "";
    for await (const text of host.stderr.pipeThrough(new TextDecoderStream())) {
      log += text;
      const found = /ws:\/\/127\.0\.0\.1:\d+\/v1\/hc/.exec(log)?.[0];
      if (found !== undefined) listening.resolve(found);
    }
    listening.reject(new Error(`the host ended before it listened: ${log}`));
  })();
  url = await listening.promise;
});

afterAll(async () => {
  host.kill();
  await host.exited;
  await hc.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

async function connect() {
  const { socket, reader } = await openWsClient(url, token);
  socket.send(HELLO);
  expect(new TextDecoder().decode(await reader.line())).toContain('"result"');
  return { socket, reader };
}

/** A client that pastes without a pause until its connection ends; ready once the core has answered one paste. */
async function pasting(): Promise<{ readonly ended: Promise<void> }> {
  const { socket, reader } = await connect();
  const ended = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve()));
  socket.send(rpcFrame(1, "terminal.run", { argv: ["cat"], bg: true }));
  const { result } = JSON.parse(new TextDecoder().decode((await reader.frame()).subarray(HEADER_BYTES)));
  let id = 2;
  const next = (): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount < 4 * PASTE.length)
      socket.send(rpcFrame(id++, "terminal.send", { terminal: result.address, text: PASTE }));
    setImmediate(next);
  };
  next();
  await reader.frame();
  return { ended };
}

test.each(STOPS)(
  "the core stops while clients paste, time %i: the host stays up and serves the next client",
  async () => {
    const clients = await Promise.all(Array.from({ length: CLIENTS }, pasting));
    await stopCore(hc.env["HC_SOCKET"] ?? "");
    await Promise.all(clients.map(({ ended }) => ended));
    expect(host.exitCode).toBeNull();
    const { socket } = await connect();
    socket.close();
  },
);
