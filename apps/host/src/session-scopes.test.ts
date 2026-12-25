import {
  base64urlEncode,
  CloseCode,
  generateX25519,
  type KeyPair,
  type PairingSecret,
  parsePairingUrl,
  rawStaticKey,
  type Stream,
} from "@doriface/crypto";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { McpSwitch } from "./state/mcp-switch.ts";
import type { Scope } from "./state/scopes.ts";
import { type E2eeClient, openE2eeClient } from "./testing/e2ee-client.ts";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "./testing/hc-session.ts";
import { signCard } from "@doriface/mesh";
import { MESH_STATUS_DOC } from "@doriface/protocol";
import { cardBody, MeshStore } from "./state/mesh.ts";
import { machine, noiseOf, signPubOf } from "./testing/mesh-history.ts";

const CLI = join(import.meta.dir, "cli.ts");
let stateDir: string;
let session: HcSession;
let host: Host;
let logs: string[];
const clients: E2eeClient[] = [];

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-session-scopes-"));
  logs = [];
  new McpSwitch(stateDir).setEnabled(true);
  session = createHcSession("doriface-session-scopes");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    lanListen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    log: (line) => void logs.push(line),
  });
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.link.close();
  await host.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

/** Runs `doriface-host pair` with `args` and reads back the link it printed. */
async function offer(...args: string[]) {
  const command = [
    process.execPath,
    CLI,
    "pair",
    "--no-qr",
    "--web-origin",
    "https://web.example",
    "--state-dir",
    stateDir,
  ];
  const run = Bun.spawn([...command, ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  const url = stdout.split("\n").find((line) => line.startsWith("https://web.example/pair#"));
  if (url === undefined) throw new Error(`pair printed no link: ${stderr}`);
  return parsePairingUrl(url);
}

async function dial(
  key: KeyPair,
  with_: { readonly stream?: Stream; readonly pairing?: PairingSecret },
): Promise<E2eeClient> {
  const e2ee = host.e2ee;
  if (e2ee === undefined) throw new Error("the host has no e2ee endpoint");
  const identity = loadHostIdentity(stateDir);
  const client = await openE2eeClient(e2ee.url, {
    hostId: identity.hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: identity.noise.publicKey,
    ...with_,
  });
  clients.push(client);
  return client;
}

const pairOn = async (link: Awaited<ReturnType<typeof offer>>, key: KeyPair): Promise<E2eeClient> =>
  dial(key, { pairing: { mode: "link", linkSecret: link.linkSecret, name: "assistant" } });

/** Whether one MCP session may run a command; what the command then answers is not looked at. */
async function asking(key: KeyPair) {
  const { link, reader } = await dial(key, { stream: "mcp" });
  let id = 0;
  return async (...args: string[]): Promise<string> => {
    const version = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
    const params = { name: "doriterm", arguments: { args }, _meta: version };
    link.send(
      new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params })}\n`),
    );
    const { result } = JSON.parse(new TextDecoder().decode(await reader.line()));
    return /needs the \w+ scope/.test(result.structuredContent.message ?? "") ? "refused" : "ran";
  };
}

/** One command for each scope, each one able to run on this host. */
const commands = (): Readonly<Record<Scope, readonly string[]>> => {
  const file = join(stateDir, "..", `${stateDir.split("/").at(-1)}.txt`);
  writeFileSync(file, "text");
  return { read: ["ls"], files: ["file", "read", file], act: ["exec", "true"], mesh: ["mesh", "invite", "device"] };
};

async function allowed(key: KeyPair): Promise<Readonly<Record<string, string>>> {
  const ask = await asking(key);
  const answers: Record<string, string> = {};
  // oxlint-disable-next-line no-await-in-loop -- one call after another on one session
  for (const [scope, args] of Object.entries(commands())) answers[scope] = await ask(...args);
  rmSync(commands().files[2] ?? "", { force: true });
  return answers;
}

const REFUSED = { files: "refused", act: "refused", mesh: "refused" };

test("a paired device's MCP session reads terminals, and what it may not do is refused and logged", async () => {
  const key = generateX25519();
  await pairOn(await offer(), key);
  expect(await allowed(key)).toEqual({ read: "ran", ...REFUSED });
  expect(
    logs.filter((line) => line.startsWith("mcp: refused a call from ")).map((line) => line.split(": ").at(-1)),
  ).toEqual(["needs files", "needs act", "needs mesh"]);
});

test.each([
  ["read", { read: "ran", ...REFUSED }],
  ["files", { read: "ran", ...REFUSED, files: "ran" }],
  ["act", { read: "ran", ...REFUSED, act: "ran" }],
  ["mesh", { read: "ran", ...REFUSED, mesh: "ran" }],
])("a device paired with --mcp %s does that and no more", async (scopes, expected) => {
  const key = generateX25519();
  await pairOn(await offer("--mcp", scopes), key);
  expect(await allowed(key)).toEqual(expected);
});

test.each(["hc", "push", "roster", undefined] as const)(
  "a device paired for MCP opens no %s stream",
  async (stream) => {
    const key = generateX25519();
    await pairOn(await offer("--mcp", "act,files,mesh"), key);
    await expect(dial(key, stream === undefined ? {} : { stream })).rejects.toMatchObject({
      code: CloseCode.UnknownDevice,
    });
  },
);

test("pairing for MCP answers the hello and serves nothing sent with it", async () => {
  const key = generateX25519();
  const client = await pairOn(await offer("--mcp", "act"), key);
  client.link.send(Buffer.concat([HELLO, rpcFrame(2, "terminal.list", {})]));
  expect(JSON.parse(new TextDecoder().decode(await client.reader.line()))).toHaveProperty("result");
  expect(await client.closed).toBe(1000);
  await expect(client.reader.line()).rejects.toThrow();

  const other = await pairOn(await offer("--mcp", "act"), generateX25519());
  other.link.send(rpcFrame(1, "terminal.list", {}));
  expect(await other.closed).toBe(CloseCode.UnknownDevice);
});

test("a change of scopes holds for the session that is open", async () => {
  const key = generateX25519();
  await pairOn(await offer("--mcp", "act"), key);
  const ask = await asking(key);
  expect(await ask("exec", "true")).toBe("ran");
  new DeviceStore(stateDir).add(key.publicKey, "assistant", undefined, ["read"]);
  expect(await ask("exec", "true")).toBe("refused");
  expect(await ask("ls")).toBe("ran");
});

test("a device paired again for MCP loses its terminal session", async () => {
  const key = generateX25519();
  new DeviceStore(stateDir).add(key.publicKey, "phone");
  const workspace = await dial(key, {});
  new DeviceStore(stateDir).add(key.publicKey, "phone", undefined, ["read"]);
  workspace.link.send(HELLO);
  expect(await workspace.closed).toBe(CloseCode.UnknownDevice);
  expect(new DeviceStore(stateDir).scopes(base64urlEncode(key.publicKey))).toEqual(["read"]);
});

test("pair refuses a scope it does not know and opens no offer", async () => {
  await expect(offer("--mcp", "root")).rejects.toThrow("unknown MCP scope: root");
});

test("a phone keeps its terminal, push and roster connections", async () => {
  const key = generateX25519();
  const paired = await pairOn(await offer(), key);
  paired.link.send(HELLO);
  expect(JSON.parse(new TextDecoder().decode(await paired.reader.line()))).toHaveProperty("result");
  const workspace = await dial(key, {});
  workspace.link.send(HELLO);
  await workspace.reader.line();
  workspace.link.send(rpcFrame(2, "terminal.list", {}));
  expect(new TextDecoder().decode(await workspace.reader.frame())).toContain("terminals");
  await dial(key, { stream: "push" });
  await dial(key, { stream: "roster" });
});

test("a mesh client's MCP session cannot remove or hide a join notice through the status document or the state files", async () => {
  const client = machine("assistant");
  const identity = loadHostIdentity(stateDir);
  const self = base64urlEncode(identity.sign.publicKey);
  const mesh = new MeshStore(stateDir, { log: () => undefined, self });
  mesh.found(identity, { name: "studio", hcId: "studio-core" });
  const meshId = mesh.read()?.meshId ?? "";
  const card = signCard(
    cardBody(
      client.identity,
      { name: "assistant", hcId: "", devicePub: noiseOf(client) },
      meshId,
      self,
      undefined,
      "client",
    ),
    client.identity.sign.secretKey,
  );
  mesh.sign(identity, (n, prev) => ({ v: 2, mesh: meshId, type: "admit", by: self, n, prev, subject: { card } }));
  const { link, reader } = await dial(client.identity.noise, { stream: "mcp" });
  const version = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
  let id = 0;
  const call = async (args: readonly string[]) => {
    link.send(
      new TextEncoder().encode(
        `${JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name: "doriterm", arguments: { args }, _meta: version } })}\n`,
      ),
    );
    const { result } = JSON.parse(new TextDecoder().decode(await reader.line()));
    return result;
  };
  const before = await call(["mesh", "status"]);
  expect(before.structuredContent.mesh.notices).toHaveLength(1);
  expect(before.structuredContent.mesh.notices[0]).toMatchObject({
    hostId: client.identity.hostId,
    name: "assistant",
  });
  const hidden = await call(["doc", "set", MESH_STATUS_DOC, JSON.stringify({ v: 1, self, notices: [] })]);
  expect(hidden).toMatchObject({
    isError: true,
    structuredContent: { kind: "refused", message: expect.stringContaining("mesh status documents") },
  });
  const edited = await call(["file", "write", join(stateDir, "mesh-joins.json"), "{}"]);
  expect(edited).toMatchObject({
    isError: true,
    structuredContent: { kind: "refused", message: "that path is the host's private state" },
  });
  const after = await call(["mesh", "status"]);
  expect(after.structuredContent.mesh.notices).toEqual(before.structuredContent.mesh.notices);
});

test("a mesh client's MCP session does all that a member may, and loses it with its membership", async () => {
  const client = machine("assistant");
  const mesh = new MeshStore(stateDir, { log: () => undefined });
  const identity = loadHostIdentity(stateDir);
  const self = base64urlEncode(identity.sign.publicKey);
  mesh.found(identity, { name: "studio", hcId: "studio-core" });
  const meshId = mesh.read()?.meshId ?? "";
  const own = { name: "assistant", hcId: "", devicePub: noiseOf(client) };
  const card = signCard(
    cardBody(client.identity, own, meshId, self, undefined, "client"),
    client.identity.sign.secretKey,
  );
  mesh.sign(identity, (n, prev) => ({ v: 2, mesh: meshId, type: "admit", by: self, n, prev, subject: { card } }));

  expect(await allowed(client.identity.noise)).toEqual({ read: "ran", files: "ran", act: "ran", mesh: "ran" });
  const ask = await asking(client.identity.noise);
  const signPubs = [signPubOf(client)];
  mesh.sign(identity, (n, prev) => ({
    v: 2,
    mesh: meshId,
    type: "revoke",
    by: self,
    n,
    prev,
    subject: { signPubs, reason: "revoke" },
  }));
  await expect(ask("ls")).rejects.toThrow();
});
