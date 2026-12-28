import { generateX25519, type KeyPair, rawStaticKey } from "@doriface/crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { addOverSsh, type Core, sshTo, startCore, startCoreWith } from "./mesh/testing/hc-mesh.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { McpSwitch } from "./state/mcp-switch.ts";
import type { Scope } from "./state/scopes.ts";
import { type E2eeClient, openE2eeClient } from "./testing/e2ee-client.ts";

// One host whose core has a second machine, `box`, added the way a person adds one. tests/relay/mcp-this-machine.test.ts
// asks the same of a mesh member.
let stateDir: string;
let near: Core;
let far: Core;
let ssh: ReturnType<typeof sshTo>;
let host: Host;
const clients: E2eeClient[] = [];

async function hc(core: Core, ...args: readonly string[]): Promise<void> {
  const run = Bun.spawn([core.session.hc, ...args], { env: core.session.env, stdin: "ignore", stdout: "ignore" });
  expect(await run.exited).toBe(0);
}

beforeAll(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-session-machines-"));
  new McpSwitch(stateDir).setEnabled(true);
  far = await startCore("far");
  ssh = sshTo(far);
  near = await startCoreWith("near", ssh.env);
  await hc(far, "run", "--bg", "--name", "theirs", "sh", "-c", "echo far-screen; read x");
  await hc(near, "run", "--bg", "--name", "ours", "sh", "-c", "echo near-screen; read x", "argument");
  await addOverSsh(near, "box", "someone@far.example");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    lanListen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: near.session.hc,
    session: near.session.name,
    env: near.session.env,
    stateDir,
    log: () => undefined,
  });
}, 30_000);

afterAll(async () => {
  for (const client of clients) client.link.close();
  await host.stop();
  await near.dispose();
  await far.dispose();
  ssh.dispose();
  rmSync(stateDir, { recursive: true, force: true });
}, 30_000);

/** An MCP session of a device paired with `scopes`: `ask` answers a request, `next` the next line. */
async function session(scopes: readonly Scope[], key: KeyPair = generateX25519()) {
  new DeviceStore(stateDir).add(key.publicKey, "assistant", undefined, scopes);
  const identity = loadHostIdentity(stateDir);
  if (host.e2ee === undefined) throw new Error("the host has no e2ee endpoint");
  const client = await openE2eeClient(host.e2ee.url, {
    hostId: identity.hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: identity.noise.publicKey,
    stream: "mcp",
  });
  clients.push(client);
  let id = 0;
  const next = async () => JSON.parse(new TextDecoder().decode(await client.reader.line()));
  const ask = async (method: string, params: object) => {
    const request = {
      jsonrpc: "2.0",
      id: ++id,
      method,
      params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    };
    client.link.send(new TextEncoder().encode(`${JSON.stringify(request)}\n`));
    return next();
  };
  const run = async (...args: readonly string[]) =>
    (await ask("tools/call", { name: "doriterm", arguments: { args } })).result.structuredContent;
  return { ask, next, run, key };
}
const printed = (answer: { readonly stdout: string }) => JSON.parse(answer.stdout);
const names = (rows: readonly { readonly name: string }[]) => rows.map((row) => row.name).toSorted();
const uri = (address: string): string => `doriterm://terminal/${encodeURIComponent(address)}`;
const REFUSED = { kind: "refused", message: expect.stringContaining("needs the machines scope") };

test("read lists this machine's terminals, with nothing of the other machine", async () => {
  const { run } = await session(["read"]);
  const listed = printed(await run("ls"));
  expect(names(listed.terminals)).toEqual(["ours"]);
  // It says so, and what the owner runs for more.
  expect(listed.note).toContain("This needs the machines scope");
  expect(listed.note).toContain('"doriface-host pair --mcp machines"');
  expect((await run("ls", "--all")).stdout).not.toContain("box");
  expect(await run("ls", "--table")).toEqual(REFUSED);
});

test.each<[string, readonly string[]]>([
  ["read", []],
  ["get", []],
  ["wait", ["--timeout", "1"]],
])("read does not %s a terminal of the other machine", async (verb, flags) => {
  const { run } = await session(["read"]);
  expect(await run(verb, ...flags, "box/t1")).toEqual(REFUSED);
  expect(await run(verb, "--json", "box/t1")).toEqual(REFUSED);
  expect((await run(verb, ...flags, "t1")).exitCode).toBe(0);
});

test("read may wait for text that holds a slash", async () => {
  const { run } = await session(["read"]);
  expect((await run("wait", "t1", "--output", "near/screen", "--timeout", "1")).exitCode).toBe(0);
});

test("read names the machines without how each is reached", async () => {
  const { run } = await session(["read"]);
  const { machines, note } = printed(await run("machine", "ls"));
  expect(note).toContain("This needs the machines scope");
  expect(machines).toEqual([{ name: "box", state: "connected", temporary: false, version: expect.any(String) }]);
});

test("read lists and reads this machine's terminal resources only", async () => {
  const { ask } = await session(["read"]);
  const { resources } = (await ask("resources/list", {})).result;
  const terminals = resources.filter((each: { uri: string }) => each.uri.startsWith("doriterm://terminal/"));
  expect(names(terminals)).toEqual(["ours"]);
  const refused = await ask("resources/read", { uri: uri("box/t1") });
  expect(refused.error.message).toContain("needs the machines scope");
  expect((await ask("resources/read", { uri: uri("t1") })).result.contents[0].text).toContain("near-screen");
});

test("read hears this machine's events only, and may not narrow a stream to the other", async () => {
  const { ask, next } = await session(["read"]);
  for (const filter of [{ terminal: "box/t1" }, { children_of: "box/t1" }]) {
    // oxlint-disable-next-line no-await-in-loop -- one request after another on one session
    const refused = await ask("events/stream", { name: "terminal.changed", arguments: filter });
    expect(refused.error.message).toContain("needs the machines scope");
  }
  expect((await ask("events/stream", { name: "terminal.changed" })).method).toBe("notifications/events/active");
  await hc(far, "run", "--bg", "--name", "far-event", "true");
  await hc(near, "run", "--bg", "--name", "near-event", "sh", "-c", "true", "argument");
  const { data } = (await next()).params;
  expect([data.type, data.data.name, data.data.argv]).toEqual(["created", "near-event", ["sh"]]);
});

test("a subscription for read takes no resource of the other machine", async () => {
  const { ask } = await session(["read"]);
  const asked = { notifications: { resourceSubscriptions: [uri("t1"), uri("box/t1")] } };
  const { params } = await ask("subscriptions/listen", asked);
  expect(params.notifications.resourceSubscriptions).toEqual([uri("t1")]);
});

test("read shows a terminal's program without its arguments; act shows the whole line", async () => {
  const argv = ["sh", "-c", "echo near-screen; read x", "argument"];
  const looked = printed(await (await session(["read"])).run("get", "t1"));
  expect([looked.argv, looked.foreground?.argv ?? ["sh"]]).toEqual([["sh"], ["sh"]]);
  expect(printed(await (await session(["read", "act"])).run("get", "t1")).argv).toEqual(argv);
});

test("files and act stay on this machine too", async () => {
  const { run } = await session(["read", "files", "act"]);
  expect(await run("file", "read", "--on", "box", "/etc/hostname")).toEqual(REFUSED);
  expect(await run("file", "list", "/etc", "--on=box")).toEqual(REFUSED);
  expect(await run("exec", "--on", "box", "true")).toEqual(REFUSED);
  expect(await run("run", "--bg", "--on", "box", "true")).toEqual(REFUSED);
  expect(await run("send", "box/t1", "hello")).toEqual(REFUSED);
  expect(await run("machine", "rename", "box", "other")).toEqual(REFUSED);
  expect((await run("exec", "echo", "--on", "a/b")).exitCode).toBe(0);
});

test("with machines, each scope holds on the other machine too", async () => {
  const { ask, run } = await session(["read", "act", "machines"]);
  expect(names(printed(await run("ls")).terminals)).toContain("theirs");
  expect((await run("read", "box/t1")).stdout).toContain("far-screen");
  expect(printed(await run("machine", "ls")).machines[0].target).toBe("someone@far.example");
  expect((await run("exec", "--on", "box", "true")).exitCode).toBe(0);
  expect((await ask("resources/read", { uri: uri("box/t1") })).result.contents[0].text).toContain("far-screen");
});

test("an open stream stops telling of the other machine when its pairing loses it", async () => {
  const { ask, next, key } = await session(["read", "machines"]);
  await ask("events/stream", { name: "terminal.changed" });
  await hc(far, "run", "--bg", "--name", "before", "sleep", "60");
  expect((await next()).params.data.data.name).toBe("before");
  new DeviceStore(stateDir).add(key.publicKey, "assistant", undefined, ["read"]);
  await hc(far, "run", "--bg", "--name", "hidden", "sleep", "60");
  await hc(near, "run", "--bg", "--name", "after", "sleep", "60");
  const heard: string[] = [];
  // oxlint-disable-next-line no-await-in-loop -- one line after another until this machine's own event
  while (!heard.includes("after")) heard.push((await next()).params.data.data.name ?? "");
  expect(heard).not.toContain("hidden");
});
