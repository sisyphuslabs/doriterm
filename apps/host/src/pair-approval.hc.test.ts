import { HcConnection, openPairing } from "@doriface/client";
import { MESH_APPROVAL_DOC, MESH_STATUS_DOC, SOLO_JOINS_DOC } from "@doriface/protocol";
import {
  agentPairingCode,
  base64urlEncode,
  CloseCode,
  formatPairingCode,
  generateX25519,
  type KeyPair,
  type ParsedPairingLink,
  parsePairingLink,
  rawStaticKey,
} from "@doriface/crypto";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { requestControl } from "./control.ts";
import type { ControlRequest } from "./control-requests.ts";
import { type Host, startHost } from "./host.ts";
import { DEVICE_OFFER_OPEN } from "./host-writers.ts";
import { spawnHcLink } from "./mesh/hc-machines.ts";
import { DeviceStore } from "./state/devices.ts";
import { SHORT_OFFER_TTL_MS } from "./state/first-device.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { McpSwitch } from "./state/mcp-switch.ts";
import { INVITES, PairingStore } from "./state/pairing.ts";
import { type E2eeClient, openE2eeClient } from "./testing/e2ee-client.ts";
import { createHcSession, HELLO, type HcSession } from "./testing/hc-session.ts";
import { client as coreClient, field } from "./testing/offer-doc-client.ts";

// `doriface-host pair` in a terminal of this very host, the way an owner runs it, and devices that use what it prints.
const CLI = join(import.meta.dir, "cli.ts");
let stateDir: string;
let session: HcSession;
let host: Host;
let logs: string[];
const clients: E2eeClient[] = [];
/** The lines on which the tests follow what the owner's terminal prints. */
const viewers: ReturnType<typeof spawnHcLink>[] = [];

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-pair-approval-"));
  logs = [];
  new McpSwitch(stateDir).setEnabled(true);
  session = createHcSession("doriface-pair-approval");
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
  for (const viewer of viewers.splice(0)) viewer.close();
  await host.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

async function hc(...args: readonly string[]): Promise<string> {
  const run = Bun.spawn([session.hc, ...args], { env: session.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [printed] = await Promise.all([new Response(run.stdout).text(), run.exited]);
  return printed;
}

async function dial(options: Partial<Parameters<typeof openE2eeClient>[1]>, key: KeyPair): Promise<E2eeClient> {
  if (host.e2ee === undefined) throw new Error("the host has no e2ee endpoint");
  const identity = loadHostIdentity(stateDir);
  const client = await openE2eeClient(host.e2ee.url, {
    hostId: identity.hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: identity.noise.publicKey,
    ...options,
  });
  clients.push(client);
  return client;
}

/** A device paired for read, and what it sees of a terminal. */
async function reader() {
  const key = generateX25519();
  new DeviceStore(stateDir).add(key.publicKey, "assistant", undefined, ["read"]);
  const { link, reader: lines } = await dial({ stream: "mcp" }, key);
  let id = 0;
  return async (...args: readonly string[]) => {
    const params = {
      name: "doriterm",
      arguments: { args },
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
    };
    const request = { jsonrpc: "2.0", id: ++id, method: "tools/call", params };
    link.send(new TextEncoder().encode(`${JSON.stringify(request)}\n`));
    return JSON.parse(new TextDecoder().decode(await lines.line())).result.structuredContent;
  };
}

/** Runs `pair` in a Doriterm terminal; `shows` waits until `text` stands there and gives what does. */
async function pairInTerminal(...args: readonly string[]) {
  await hc(
    "run",
    "--bg",
    "--name",
    "owner",
    process.execPath,
    CLI,
    "pair",
    "--no-qr",
    "--state-dir",
    stateDir,
    ...args,
  );
  const link = spawnHcLink({ hc: session.hc, session: session.name, env: session.env });
  viewers.push(link);
  const core = await HcConnection.open(link);
  const output = await core.attach({ terminal: "owner", observe: true, cols: 80, rows: 24 });
  let printed = Promise.withResolvers<void>();
  output.onData(() => {
    printed.resolve();
    printed = Promise.withResolvers();
  });
  const shows = async (text: string): Promise<string> => {
    // Taken before the screen is read, so whatever is printed from then on brings another read.
    const more = printed.promise;
    const screen = await hc("read", "owner", "--lines", "200");
    if (screen.includes(text)) return screen;
    await more;
    return shows(text);
  };
  // Keys, one by one: `hc send` pastes and then waits a second for the program to take it.
  const answer = (text: string) =>
    hc("keys", "owner", ...[...text].map((key) => (key === " " ? "space" : key)), "enter");
  return { shows, answer };
}
const linkOn = (screen: string): ParsedPairingLink => {
  const url = /doriface:\/\/pair#\S+/.exec(screen)?.[0];
  if (url === undefined) throw new Error(`no link on the screen:\n${screen}`);
  return parsePairingLink(url);
};

/** A device that uses the link: `digits` is what it shows, `connected` whether the host let it in. */
async function device(link: ParsedPairingLink, name: string, wait: boolean) {
  const key = generateX25519();
  const pairing = { mode: "link", linkSecret: link.linkSecret, name, wait } as const;
  const { link: secure, closed } = await dial({ pairing }, key);
  const asked = Promise.withResolvers<string>();
  const opened = openPairing(secure, {
    waitMs: 60_000,
    onWaiting: () => asked.resolve(agentPairingCode(secure.handshakeHash)),
  });
  const connected = opened.then(
    () => true,
    () => false,
  );
  /** What the app shows when it cannot connect. */
  const said = opened.then(
    () => "",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  const stored = (): boolean =>
    new DeviceStore(stateDir).list().some((each) => each.clientStaticPub === base64urlEncode(key.publicKey));
  return { key, digits: asked.promise, connected, said, closed, stored };
}

test("a device that opens the link from the terminal connects only once the owner typed its digits", async () => {
  const terminal = await pairInTerminal();
  await terminal.shows("Keep this open");
  const read = await reader();
  const shownLink = linkOn((await read("read", "owner", "--lines", "200")).stdout);
  const other = await device(shownLink, "iPhone", true);
  const first = await Promise.race([other.digits.then(() => "asked"), other.connected.then(() => "connected")]);
  expect(first).toBe("asked");
  const digits = await other.digits;
  const screen = await terminal.shows("Digits:");
  expect(screen).toContain('calls itself "iPhone"');
  // The digits are on the device alone: not on the terminal, and not in what a session may ask the host.
  const told = JSON.stringify([
    screen,
    await read("mesh", "status"),
    await requestControl(stateDir, { op: "mesh-pending" }),
  ]);
  expect(told.replaceAll(/\D/g, "")).not.toContain(digits.replaceAll(/\D/g, ""));
  expect(other.stored()).toBe(false);
  await terminal.answer("");
  await terminal.shows("nothing was connected");
  expect([await other.connected, await other.closed, other.stored()]).toEqual([false, CloseCode.UnknownDevice, false]);
});

test("the owner's own device connects once its digits are typed", async () => {
  const terminal = await pairInTerminal();
  const phone = await device(linkOn(await terminal.shows("Keep this open")), "phone", true);
  const digits = await phone.digits;
  await terminal.shows("Digits:");
  await terminal.answer(digits);
  expect(await phone.connected).toBe(true);
  expect(phone.stored()).toBe(true);
  const workspace = await dial({}, phone.key);
  workspace.link.send(HELLO);
  expect(JSON.parse(new TextDecoder().decode(await workspace.reader.line()))).toHaveProperty("result");
});

test("three wrong codes end the request, and the link is spent", async () => {
  const terminal = await pairInTerminal();
  const link = linkOn(await terminal.shows("Keep this open"));
  const phone = await device(link, "phone", true);
  const wrong = (await phone.digits) === "000 000" ? "111111" : "000000";
  await terminal.shows("Digits:");
  await terminal.answer(wrong);
  await terminal.shows("2 tries left");
  await terminal.answer(wrong);
  await terminal.shows("1 tries left");
  await terminal.answer(wrong);
  await terminal.shows("nothing was connected");
  expect([await phone.connected, phone.stored()]).toEqual([false, false]);
  await expect(
    dial({ pairing: { mode: "link", linkSecret: link.linkSecret, name: "again", wait: true } }, generateX25519()),
  ).rejects.toMatchObject({ code: CloseCode.UnknownDevice });
});

test("a second device neither replaces the one that waits nor waits behind it", async () => {
  const terminal = await pairInTerminal();
  const link = linkOn(await terminal.shows("Keep this open"));
  const first = await device(link, "first", true);
  const digits = await first.digits;
  await expect(
    dial({ pairing: { mode: "link", linkSecret: link.linkSecret, name: "second", wait: true } }, generateX25519()),
  ).rejects.toMatchObject({ code: CloseCode.UnknownDevice });
  expect(Object(await requestControl(stateDir, { op: "mesh-pending" })).name).toBe("first");
  await terminal.shows("Digits:");
  await terminal.answer(digits);
  expect(await first.connected).toBe(true);
});

test("the app's own request to join this mesh leaves a device that waits for the owner in its place", async () => {
  const terminal = await pairInTerminal();
  const phone = await device(linkOn(await terminal.shows("Keep this open")), "phone", true);
  const digits = await phone.digits;
  await terminal.shows("Digits:");
  // The host answers its core's documents from its first client on.
  const own = generateX25519();
  new DeviceStore(stateDir).add(own.publicKey, "desktop");
  const line = await dial({}, own);
  line.link.send(HELLO);
  await line.reader.line();
  const app = await coreClient(session);
  try {
    await app.request("own", true, true);
    const answer = await app.until(
      (value) => field(value, "link") !== undefined || field(value, "error") !== undefined,
    );
    expect(field(answer, "error")).toBe(DEVICE_OFFER_OPEN);
    await terminal.answer(digits);
    expect(await phone.connected).toBe(true);
    // Nobody waits any more, so the app is asked in.
    await app.request("own again", true, true);
    const opened = await app.until(
      (value) => field(value, "request") === "own again" && field(value, "link") !== undefined,
    );
    // Used at once, so one that a page loaded anew left behind soon stands in nobody's way.
    expect(Number(field(opened, "expiresAt"))).toBeLessThanOrEqual(Date.now() + SHORT_OFFER_TTL_MS);
  } finally {
    await app.close();
  }
});

test("an app that cannot wait is sent away with the link unspent, and the terminal says to update it", async () => {
  const terminal = await pairInTerminal();
  const link = linkOn(await terminal.shows("Keep this open"));
  const old = await device(link, "old phone", false);
  expect(await old.said).toBe("Update Doriterm on this device, then use this invite again.");
  expect([await old.connected, await old.closed, old.stored()]).toEqual([false, CloseCode.UnknownDevice, false]);
  expect(await terminal.shows("update the app on it")).toContain('"old phone" cannot connect yet');
  const updated = await device(link, "phone", true);
  await terminal.shows("Digits:");
  await terminal.answer(await updated.digits);
  expect(await updated.connected).toBe(true);
});

/** The first joins this host publishes: it writes its documents from its first client on. */
async function firstPublishedJoins(): Promise<{ readonly published: Promise<unknown> }> {
  const link = spawnHcLink({ hc: session.hc, session: session.name, env: session.env });
  const core = await HcConnection.open(link);
  const published = Promise.withResolvers<unknown>();
  const read = async (): Promise<void> => {
    const { value } = await core.call("doc.get", { name: SOLO_JOINS_DOC });
    published.resolve(value);
    core.close();
    link.close();
  };
  (await core.subscribe()).onEvent((event) => {
    if (event.type !== "doc" || event.data.name !== SOLO_JOINS_DOC) return;
    void read().catch(published.reject);
  });
  const phone = generateX25519();
  new DeviceStore(stateDir).add(phone.publicKey, "phone");
  const { link: line, reader: lines } = await dial({}, phone);
  line.send(HELLO);
  await lines.line();
  return { published: published.promise };
}

test("an assistant's request says what it may do, a device's says nothing of the kind", async () => {
  const { published } = await firstPublishedJoins();
  const terminal = await pairInTerminal("--mcp", "act");
  const assistant = await device(linkOn(await terminal.shows("Keep this open")), "claude", true);
  const digits = await assistant.digits;
  const asked = Object(await requestControl(stateDir, { op: "mesh-pending" }));
  expect([asked.kind, asked.mcp, asked.via]).toEqual(["agent", ["read", "act"], "lan"]);
  await terminal.shows("Digits:");
  // Another assistant that may read finds the digits nowhere, and without them nobody lets this one in.
  const read = await reader();
  const seen: unknown[] = [];
  const looks = [
    ["read", "owner", "--lines", "200"],
    ["mesh", "status"],
  ];
  for (const args of [
    ...looks,
    ...[SOLO_JOINS_DOC, MESH_STATUS_DOC, MESH_APPROVAL_DOC].map((name) => ["doc", "get", name]),
  ])
    // oxlint-disable-next-line no-await-in-loop -- one request after another on one session
    seen.push(await read(...args));
  const solo = JSON.stringify(await published);
  expect(solo).toContain(asked.nonce);
  for (const shown of [JSON.stringify([asked, seen]), solo])
    expect([shown.includes(digits), shown.includes(digits.replace(" ", ""))]).toEqual([false, false]);
  const approve = { op: "mesh-approve", nonce: asked.nonce, approve: true } as const;
  await expect(requestControl(stateDir, approve)).rejects.toThrow("update this client to approve");
  expect(assistant.stored()).toBe(false);
  await terminal.answer(digits);
  expect(await assistant.connected).toBe(true);
  expect(new DeviceStore(stateDir).scopes(base64urlEncode(assistant.key.publicKey))).toEqual(["read", "act"]);
});

async function pairScripted(...args: readonly string[]) {
  const command = [process.execPath, CLI, "pair", "--no-qr", "--state-dir", stateDir, ...args];
  const run = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [printed, said, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { printed, said, code };
}

test("without a terminal pair opens no offer, and says where to run it", async () => {
  const refused = await pairScripted();
  expect(refused.code).not.toBe(0);
  expect(refused.said).toContain("run it in a terminal");
  expect(refused.said.split("usage:")[0]).not.toContain("--auto");
  expect(refused.printed).not.toContain("doriface://");
});

/** A request as any program of this user may send it. */
const asked = (request: object): Promise<unknown> => requestControl(stateDir, request as ControlRequest);

/** The files of invites that ask nobody. */
const inviteFiles = (): string[] =>
  existsSync(join(stateDir, INVITES))
    ? readdirSync(join(stateDir, INVITES)).map((name) => join(stateDir, INVITES, name))
    : [];

test("a script connects a new host's first device with --auto, from a file only its user can read", async () => {
  const opened = await pairScripted("--auto");
  const [file = ""] = inviteFiles();
  expect([opened.code, opened.printed.includes(file), statSync(file).mode & 0o777]).toEqual([0, true, 0o600]);
  const phone = await device(linkOn(readFileSync(file, "utf8")), "phone", false);
  expect(await phone.connected).toBe(true);
  expect(logs).toContain('paired device "phone" without asking: its offer was opened with pair --auto');
  expect(inviteFiles()).toEqual([]);
});

test("an assistant that a script let in is told of for as long as it is paired, one the owner let in for 7 days", async () => {
  await pairScripted("--auto", "--mcp", "read");
  const [file = ""] = inviteFiles();
  const assistant = await device(linkOn(readFileSync(file, "utf8")), "claude", false);
  await assistant.connected;
  const store = new DeviceStore(stateDir);
  expect(store.recent(new Date())).toMatchObject([{ kind: "agent", name: "claude", unasked: true }]);
  const inEightDays = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
  expect(store.recent(inEightDays).map(({ name }) => name)).toEqual(["claude"]);

  const terminal = await pairInTerminal();
  const phone = await device(linkOn(await terminal.shows("Keep this open")), "phone", true);
  await terminal.shows("Digits:");
  await terminal.answer(await phone.digits);
  expect(await phone.connected).toBe(true);
  expect(store.recent(new Date()).map(({ name, unasked }) => [name, unasked])).toEqual([
    ["claude", true],
    ["phone", undefined],
  ]);
  expect(store.recent(inEightDays).map(({ name }) => name)).toEqual(["claude"]);
});

test("the offer of pair --auto lives two minutes, and its link connects nothing after them", async () => {
  const before = Date.now();
  await pairScripted("--auto");
  const pairing = new PairingStore(stateDir);
  const expiresAt = pairing.read()?.expiresAt ?? 0;
  expect(expiresAt - before).toBeGreaterThanOrEqual(120_000);
  expect(expiresAt - Date.now()).toBeLessThanOrEqual(120_000);
  expect(pairing.claimLink(expiresAt - 1)).toHaveProperty("secret");
  expect(pairing.claimLink(expiresAt)).toMatchObject({ reason: "the pairing offer expired" });
  expect([pairing.read(), inviteFiles()]).toEqual([undefined, []]);
});

test("the host alone names an invite's file, and answers an invite that asks nobody with its path only", async () => {
  const keys = join(stateDir, "host-keys.json");
  const identity = readFileSync(keys, "utf8");
  const link = { relay: "https://relay.example" };
  for (const op of ["pair", "mesh-pair"] as const) {
    for (const file of [keys, "host-keys.json", join(stateDir, "new")]) {
      // oxlint-disable-next-line no-await-in-loop -- the host holds one offer at a time
      await expect(asked({ op, auto: true, link, file })).rejects.toThrow("the host names an invite's file itself");
    }
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(asked({ op, auto: true })).rejects.toThrow("update the command or skill that asked");
    expect([new PairingStore(stateDir).read(), inviteFiles()]).toEqual([undefined, []]);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const answer = await asked({ op, auto: true, link });
    const [file = ""] = inviteFiles();
    expect(Object.keys(Object(answer)).toSorted()).toEqual(["expiresAt", "file", "fingerprint"]);
    expect(answer).toMatchObject({ file });
    const secret = base64urlEncode(new PairingStore(stateDir).read()?.linkSecret ?? new Uint8Array());
    expect([readFileSync(file, "utf8").includes(secret), JSON.stringify(answer).includes(secret)]).toEqual([
      true,
      false,
    ]);
    // Another offer takes the file along.
    new PairingStore(stateDir).offer();
    new PairingStore(stateDir).expire(Number.POSITIVE_INFINITY);
    expect(inviteFiles()).toEqual([]);
  }
  // A name this host did not give deletes nothing, though it stands in the stored offer.
  for (const file of ["../host-keys.json", keys]) {
    new PairingStore(stateDir).offer();
    const stored = join(stateDir, "pairing.json");
    writeFileSync(stored, JSON.stringify({ ...JSON.parse(readFileSync(stored, "utf8")), file }));
    new PairingStore(stateDir).expire(Number.POSITIVE_INFINITY);
    expect(existsSync(stored)).toBe(false);
  }
  expect(readFileSync(keys, "utf8")).toBe(identity);
});

test("pair --auto shows no link in its terminal, and its link asks once a device is paired", async () => {
  const terminal = await pairInTerminal("--auto");
  await terminal.shows("expires ");
  const read = await reader();
  const { stdout } = await read("read", "owner", "--lines", "200");
  const code = formatPairingCode(new PairingStore(stateDir).read()?.code ?? "");
  expect([stdout.includes("fingerprint"), stdout.includes("pair#"), stdout.includes(code)]).toEqual([
    true,
    false,
    false,
  ]);
  const link = linkOn(readFileSync(inviteFiles()[0] ?? "", "utf8"));
  const phone = await device(link, "iPhone", true);
  expect(await Promise.race([phone.digits.then(() => "asked"), phone.connected.then(() => "connected")])).toBe("asked");
  expect(phone.stored()).toBe(false);
});

test("pair --auto is refused once a device is paired, by the running host and without one", async () => {
  new DeviceStore(stateDir).add(generateX25519().publicKey, "phone");
  const refused = await pairScripted("--auto");
  expect(refused.code).not.toBe(0);
  expect(refused.said).toContain("a device is paired with this host already: run doriface-host pair in a terminal");
  await host.stop();
  expect((await pairScripted("--auto")).said).toContain("a device is paired with this host already");
  expect(inviteFiles()).toEqual([]);
});

/** The link the desktop app gets over host.sock, and its answer there with the digits it shows. */
async function appLink(): Promise<ParsedPairingLink> {
  return parsePairingLink(Object(await requestControl(stateDir, { op: "pair-offer" })).offer.link);
}
async function answerApp(code: string): Promise<unknown> {
  const { nonce } = Object(await requestControl(stateDir, { op: "mesh-pending" }));
  return requestControl(stateDir, { op: "mesh-approve", nonce, approve: true, code });
}

test("this computer's desktop app answers for itself: with the digits of its own handshake, over host.sock", async () => {
  const app = await device(await appLink(), "Doriterm", true);
  expect(await answerApp(await app.digits)).toEqual({ decided: true });
  expect([await app.connected, app.stored()]).toEqual([true, true]);
  expect(logs).toContain('control: approved "Doriterm" over host.sock');

  // Another device on the app's link: the app's own digits are not that device's.
  const other = await device(await appLink(), "Doriterm", true);
  const digits = (await other.digits) === "000 000" ? "111 111" : "000 000";
  await expect(answerApp(digits)).rejects.toThrow("the code does not match, 2 tries left");
  expect(other.stored()).toBe(false);
});
