import {
  agentPairingCode,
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
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HcConnection } from "@doriface/client";
import {
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  MESH_STATUS_DOC,
  PAIRED_DEVICES_DOC,
  SOLO_JOINS_DOC,
} from "@doriface/protocol";
import { spawnHcLink } from "./mesh/hc-machines.ts";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { McpSwitch } from "./state/mcp-switch.ts";
import { pairCommand } from "./commands/pair.ts";
import { requestControl } from "./control.ts";
import { pendingFromWire } from "./state/pairing.ts";
import { type Scope, SCOPES, scopesOf } from "./state/scopes.ts";
import { scriptOffer } from "./testing/app-offer.ts";
import { type E2eeClient, openE2eeClient } from "./testing/e2ee-client.ts";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "./testing/hc-session.ts";
import { signCard } from "@doriface/mesh";
import { cardBody, MeshStore } from "./state/mesh.ts";
import { machine, noiseOf, signPubOf } from "./testing/mesh-history.ts";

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

/** An ordinary offer as the app shows it, or one for `--mcp <scopes>` as the terminal's `pair` opens it. */
async function offer(scopes?: string): Promise<{ readonly linkSecret: Uint8Array }> {
  if (scopes === undefined) return parsePairingUrl((await scriptOffer(stateDir)).url);
  return pendingFromWire(await requestControl(stateDir, { op: "pair", mcp: scopesOf(scopes.split(",")) }));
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

/** Pairs `key` on an offer; an assistant's waits for its owner, who types the digits it shows. */
async function pairOn(link: Awaited<ReturnType<typeof offer>>, key: KeyPair): Promise<E2eeClient> {
  const client = await dial(key, { pairing: { mode: "link", linkSecret: link.linkSecret, name: "assistant" } });
  if ("agent" in link && link.agent === true) {
    const { nonce } = Object(await requestControl(stateDir, { op: "mesh-pending" }));
    const code = agentPairingCode(client.link.handshakeHash);
    await requestControl(stateDir, { op: "mesh-approve", nonce, approve: true, code });
  }
  return client;
}

/** One MCP session's calls, and what each is answered. */
async function calling(key: KeyPair) {
  const { link, reader } = await dial(key, { stream: "mcp" });
  let id = 0;
  return async (...args: string[]): Promise<string> => {
    const version = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
    const params = { name: "doriterm", arguments: { args }, _meta: version };
    link.send(
      new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params })}\n`),
    );
    const { result } = JSON.parse(new TextDecoder().decode(await reader.line()));
    return JSON.stringify(result.structuredContent);
  };
}

/** Whether one MCP session may run a command; what the command then answers is not looked at. */
async function asking(key: KeyPair) {
  const call = await calling(key);
  return async (...args: string[]) => (/needs the \w+ scope/.test(await call(...args)) ? "refused" : "ran");
}

/** One command for each scope that is about this machine, each one able to run on this host. */
const commands = (): Readonly<Record<Exclude<Scope, "machines">, readonly string[]>> => {
  const file = join(stateDir, "..", `${stateDir.split("/").at(-1)}.txt`);
  writeFileSync(file, "text");
  return {
    read: ["ls"],
    files: ["file", "read", file],
    act: ["exec", "true"],
    mesh: ["mesh", "invite", "device"],
  };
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

function admitClient() {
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
  return { client, mesh, identity, self, meshId };
}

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
  await pairOn(await offer(scopes), key);
  expect(await allowed(key)).toEqual(expected);
});

test.each(["hc", "push", "roster", undefined] as const)(
  "a device paired for MCP opens no %s stream",
  async (stream) => {
    const key = generateX25519();
    await pairOn(await offer("act,files,mesh"), key);
    await expect(dial(key, stream === undefined ? {} : { stream })).rejects.toMatchObject({
      code: CloseCode.UnknownDevice,
    });
  },
);

test("pairing for MCP answers the hello and serves nothing sent with it", async () => {
  const key = generateX25519();
  const client = await pairOn(await offer("act"), key);
  client.link.send(Buffer.concat([HELLO, rpcFrame(2, "terminal.list", {})]));
  expect(JSON.parse(new TextDecoder().decode(await client.reader.line()))).toHaveProperty("result");
  expect(await client.closed).toBe(1000);
  await expect(client.reader.line()).rejects.toThrow();

  const other = await pairOn(await offer("act"), generateX25519());
  other.link.send(rpcFrame(1, "terminal.list", {}));
  expect(await other.closed).toBe(CloseCode.UnknownDevice);
});

test("every way a device pairs is on this host's record, an assistant's too, and a disconnect does not take it off", async () => {
  await pairOn(await offer(), generateX25519());
  await pairOn(await offer("act"), generateX25519());
  const store = new DeviceStore(stateDir);
  const recorded = () => store.recent(new Date()).map(({ kind, name }) => [kind, name]);
  const both = [
    ["device", "assistant"],
    ["agent", "assistant"],
  ];
  expect(recorded()).toEqual(both);
  for (const { clientStaticPub } of store.list()) store.revoke(clientStaticPub);
  expect([store.list(), recorded()]).toEqual([[], both]);
});

test("a change of scopes holds for the session that is open", async () => {
  const key = generateX25519();
  await pairOn(await offer("act"), key);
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

test("the owner's documents and the core's saved copy of them reach no assistant, whatever its scopes", async () => {
  const core = await HcConnection.open(spawnHcLink({ hc: session.hc, session: session.name, env: session.env }));
  const feed = await core.subscribe();
  const saved = new Promise<void>((resolve) => {
    feed.onEvent((event) => {
      if (event.type === "doc" && event.data.name === MESH_OFFER_DOC) resolve();
    });
  });
  await core.call("doc.set", { name: MESH_OFFER_DOC, value: { request: "r1", error: "OWNERS-TEXT" }, version: 0 });
  await saved;
  core.close();
  const state = join(session.env["XDG_STATE_HOME"] ?? "", "herdr-core");
  const folder = readdirSync(state).find((name) => name.startsWith(session.name)) ?? "";
  const file = join(state, folder, "docs.json");
  expect(readFileSync(file, "utf8")).toContain("OWNERS-TEXT");
  writeFileSync(join(state, "..", "notes.txt"), "OWNERS-TEXT in a note\n");

  const key = generateX25519();
  new DeviceStore(stateDir).add(key.publicKey, "assistant", undefined, SCOPES);
  const call = await calling(key);
  const refused = [
    ...[MESH_APPROVAL_DOC, MESH_OFFER_DOC, MESH_STATUS_DOC, PAIRED_DEVICES_DOC, SOLO_JOINS_DOC].flatMap((name) => [
      ["doc", "get", name],
      ["doc", "set", name, "null"],
    ]),
    ["file", "read", file],
    ["file", "bytes", file],
  ];
  for (const args of refused) {
    // oxlint-disable-next-line no-await-in-loop -- one call after another on one session
    expect([args, JSON.parse(await call(...args)).kind]).toEqual([args, "refused"]);
  }
  const found = await call("file", "grep", join(state, ".."), "OWNERS-TEXT");
  expect([found.includes("notes.txt"), found.includes("docs.json")]).toEqual([true, false]);
});

test("pair refuses a scope it does not know and opens no offer", async () => {
  await expect(pairCommand(["--mcp", "root", "--state-dir", stateDir], () => undefined)).rejects.toThrow(
    "unknown MCP scope: root",
  );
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
  const call = await calling(client.identity.noise);
  const status = async () =>
    (JSON.parse(await call("mesh", "status")) as { readonly mesh?: { readonly notices?: readonly unknown[] } }).mesh;
  const before = await status();
  expect(before?.notices).toHaveLength(1);
  const hidden = JSON.parse(await call("doc", "set", MESH_STATUS_DOC, JSON.stringify({ v: 1, self, notices: [] }))) as {
    readonly kind?: string;
    readonly message?: string;
  };
  expect(hidden).toMatchObject({ kind: "refused", message: expect.stringContaining("not read or written over MCP") });
  const read = JSON.parse(await call("doc", "get", MESH_STATUS_DOC)) as { readonly kind?: string };
  expect(read.kind).toBe("refused");
  const edited = JSON.parse(await call("file", "write", join(stateDir, "mesh-joins.json"), "{}")) as {
    readonly kind?: string;
    readonly message?: string;
  };
  expect(edited).toMatchObject({ kind: "refused", message: "that path is the host's private state" });
  expect((await status())?.notices).toEqual(before?.notices);
});

test("the warning about missing joins is confirmed over no session, paired or of the mesh, whatever its scopes", async () => {
  const { client, mesh } = admitClient();
  rmSync(join(stateDir, "mesh-joins.json"));
  const paired = generateX25519();
  new DeviceStore(stateDir).add(paired.publicKey, "assistant", undefined, SCOPES);
  const cli = join(import.meta.dir, "cli.ts");
  const confirm = `echo y | '${process.execPath}' '${cli}' devices seen --state-dir '${stateDir}'`;
  for (const key of [paired, client.identity.noise]) {
    // oxlint-disable-next-line no-await-in-loop -- one session after another
    const call = await calling(key);
    // oxlint-disable-next-line no-await-in-loop -- one call after another on one session
    const edited = await call("file", "edit", join(stateDir, "mesh.json"), "--old", '"joins"', "--new", '"gone"');
    expect(JSON.parse(edited).kind).toBe("refused");
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await call("exec", "sh", "-c", confirm)).toContain("not confirmed");
    expect(mesh.lostJoins()).toMatchObject({ problem: "damaged", lost: expect.any(String) });
  }
});

test("a mesh client's MCP session does all that a member may, and loses it with its membership", async () => {
  const { client, mesh, identity, self, meshId } = admitClient();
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
