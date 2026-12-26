import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { createHcSession } from "../../host/src/testing/hc-session.ts";
import { hcSocketPath, RemoteForwardClient } from "../src/main/remote-forward.ts";

const HEADER = 9;
const DATA = 0;
const roots: string[] = [];
const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

test("opens net.forward on hc and closes the held framed call", async () => {
  const root = await mkdtemp("/tmp/doriterm-forward-");
  roots.push(root);
  const path = join(root, "hc.sock");
  let request: unknown;
  const server = createServer((socket) => {
    let buffered = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      const line = buffered.indexOf(10);
      if (line < 0) return;
      buffered = buffered.subarray(line + 1);
      if (buffered.length < HEADER) return;
      const len = buffered.readUInt32LE(5);
      if (buffered.length < HEADER + len) return;
      request = JSON.parse(buffered.subarray(HEADER, HEADER + len).toString());
      socket.write(
        Buffer.concat([
          Buffer.from("\n"),
          frame(
            0,
            DATA,
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: { id: 9, url: "http://127.0.0.1:43123", port: 43123 } }),
          ),
        ]),
      );
      buffered = buffered.subarray(HEADER + len);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const client = new RemoteForwardClient(() => path);
  const forward = await client.forward("build-box", 3000);
  expect(forward.localPort).toBe(43123);
  expect(forward.url).toBe("http://127.0.0.1:43123");
  expect(request).toMatchObject({ method: "net.forward", params: { port: 3000, on: "build-box" } });
  forward.close();
  await forward.closed;
});

test("handles hello and framed net.forward reply split across multiple chunks including 0x0a bytes in header", async () => {
  const root = await mkdtemp("/tmp/doriterm-forward-");
  roots.push(root);
  const path = join(root, "hc.sock");
  const server = createServer((socket) => {
    let buffered = Buffer.alloc(0);
    let helloDone = false;
    let replied = false;
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      if (replied) return;
      buffered = Buffer.concat([buffered, chunk]);
      if (!helloDone) {
        const line = buffered.indexOf(10);
        if (line < 0) return;
        buffered = buffered.subarray(line + 1);
        helloDone = true;
      }
      if (buffered.length < HEADER) return;
      const len = buffered.readUInt32LE(5);
      if (buffered.length < HEADER + len) return;
      replied = true;
      buffered = buffered.subarray(HEADER + len);
      // Pad JSON payload so its byte length has low byte 0x0a (266 = 0x10a) to verify binary headers are never split on 0x0a.
      const base = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { id: 11, url: "http://127.0.0.1:44123", port: 44123 },
      });
      const padded = `${base}${" ".repeat(Math.max(0, 266 - Buffer.byteLength(base)))}`;
      const replyFrame = frame(0, DATA, padded);
      expect(replyFrame[5]).toBe(0x0a);
      // Send hello line alone first, then split the binary frame across three separate writes.
      socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: 0, result: {} })}\n`, () => {
        socket.write(replyFrame.subarray(0, 6), () => {
          socket.write(replyFrame.subarray(6, 40), () => {
            socket.write(replyFrame.subarray(40));
          });
        });
      });
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const client = new RemoteForwardClient(path);
  const forward = await client.forward("build-box", 5173);
  expect(forward.localPort).toBe(44123);
  expect(forward.url).toBe("http://127.0.0.1:44123");
  forward.close();
  await forward.closed;
});

test("a real core's own answer to net.forward agrees with what it is said to support (#5048)", async () => {
  const session = createHcSession("doriterm-loopback");
  try {
    const direct = session.connect();
    const ask = async (id: number, method: string, params: object): Promise<unknown> => {
      await direct.write(new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`));
      return JSON.parse(new TextDecoder().decode(await direct.reader.line()));
    };
    const hello = await ask(0, "hello", {});
    const called = JSON.stringify(await ask(1, "net.forward", { port: 3000, on: "no-such-machine" }));
    const client = new RemoteForwardClient(() => hcSocketPath({ ...session.env, HC_SESSION: session.name }));
    const support = await client.support();
    expect(hello).toMatchObject({ result: { core: { id: support?.core } } });
    expect(support?.net).toBe(!called.includes('"unknown_method"'));
    direct.end();
  } finally {
    await session.dispose();
  }
});

test("support is read from the methods of each hello; no core, a stuck one or an answer without a core is null", async () => {
  const root = await mkdtemp("/tmp/doriterm-forward-");
  roots.push(root);
  const path = join(root, "hc.sock");
  const client = new RemoteForwardClient(() => path);
  expect(await client.support()).toBeNull();
  const answers = [hello(["hello"]), hello(["hello", "net.forward"]), "not json\n", '{"result":{"methods":[]}}\n'];
  const server = createServer((socket) => {
    const next = answers.shift();
    if (next !== undefined) socket.write(next);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(path, resolve));
  expect([await client.support(), await client.support(), await client.support(), await client.support()]).toEqual([
    { core: "c0ffee", net: false },
    { core: "c0ffee", net: true },
    null,
    null,
  ]);
  // No answer is left: this core accepts and never says hello.
  expect(await client.support(20)).toBeNull();
});

test("uses HC_SOCKET before the default state path", () => {
  expect(hcSocketPath({ HC_SOCKET: "/tmp/custom.sock", HOME: "/tmp/home" })).toBe("/tmp/custom.sock");
});

/** A core's hello line that lists `methods`. */
const hello = (methods: readonly string[]) =>
  `${JSON.stringify({ jsonrpc: "2.0", id: 0, result: { core: { id: "c0ffee" }, features: ["net"], methods } })}\n`;

const frame = (channel: number, kind: number, payload: string): Buffer => {
  const bytes = Buffer.from(payload);
  const out = Buffer.alloc(HEADER + bytes.length);
  out.writeUInt32LE(channel, 0);
  out.writeUInt8(kind, 4);
  out.writeUInt32LE(bytes.length, 5);
  bytes.copy(out, HEADER);
  return out;
};

const none = (): boolean => false;
const inState = (session: string): string => join("/s", "herdr-core", session, `${session}.sock`);

test("the app asks the core its host serves: a named socket, the profile's, a named session, the default (#5366)", () => {
  const profile = { XDG_STATE_HOME: "/s", DORITERM_PROFILE: "work" };
  expect(hcSocketPath(profile, none)).toBe(inState("doriterm-work"));
  expect(hcSocketPath({ ...profile, DORITERM_PROFILE: "" }, none)).toBe(inState("default"));
  expect(hcSocketPath({ ...profile, HC_SESSION: "named" }, none)).toBe(inState("doriterm-work"));
  expect(hcSocketPath({ XDG_STATE_HOME: "/s", HC_SESSION: "named" }, none)).toBe(inState("named"));
  expect(hcSocketPath({ ...profile, HC_SOCKET: "/tmp/custom.sock" }, none)).toBe("/tmp/custom.sock");
});

test("a core that listens in the runtime dir is found there, a profile's too (#5366)", () => {
  const listening = join("/r", "herdr-core", "doriterm-work.sock");
  const env = { XDG_RUNTIME_DIR: "/r", XDG_STATE_HOME: "/s", DORITERM_PROFILE: "work" };
  expect(hcSocketPath(env, (path) => path === listening)).toBe(listening);
});

test("a misspelt profile leaves the app running and is said to have no core", async () => {
  const client = new RemoteForwardClient(() => hcSocketPath({ XDG_STATE_HOME: "/s", DORITERM_PROFILE: "../x" }));
  expect(await client.support()).toBeNull();
});
