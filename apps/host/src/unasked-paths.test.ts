import { generateX25519, parsePairingUrl, rawStaticKey, relayWebSocketUrl } from "@doriface/crypto";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { requestControl } from "./control.ts";
import { type Host, startHost } from "./host.ts";
import { inviteFileFromWire } from "./invite-file.ts";
import { DeviceStore } from "./state/devices.ts";
import { PairingStore } from "./state/pairing.ts";
import { markLine } from "./system-log/join-mark.ts";
import { FakeRelay } from "./testing/fake-relay.ts";
import { appOffer } from "./testing/app-offer.ts";
import { openE2eeClient } from "./testing/e2ee-client.ts";
import { ownerLetsIn } from "./testing/owner.ts";
import { createHcSession, HELLO, type HcSession } from "./testing/hc-session.ts";
import { client, field } from "./testing/offer-doc-client.ts";
import { RelayClientBridge } from "./testing/relay-client-bridge.ts";
import { openWsClient } from "./testing/ws-client.ts";

// Every way an invite is opened, each on a running host that nothing is saved on yet: whom it asks, and once something is saved.
setDefaultTimeout(60_000);

const CLI = join(import.meta.dir, "cli.ts");

interface Running {
  readonly dir: string;
  readonly session: HcSession;
  readonly host: Host;
  readonly token: string;
  readonly logs: string[];
  /** What it wrote to the system's log. */
  readonly system: string[];
}
let relay: FakeRelay;
let bridge: RelayClientBridge;
const running: Running[] = [];

async function start(name: string, inviting = false): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), `dh-paths-${name}-`));
  const session = createHcSession(`paths-${name}`);
  const token = generateToken();
  const logs: string[] = [];
  const system: string[] = [];
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir: dir,
    ...(inviting ? { relay: { url: relay.url } } : {}),
    systemLog: {
      write: async (hostId, mark) => void system.push(markLine(hostId, mark)),
      read: async () => ({ marks: [] }),
    },
    log: (line) => void logs.push(line),
  });
  const started = { dir, session, host, token, logs, system };
  running.push(started);
  return started;
}

beforeAll(() => {
  relay = new FakeRelay();
  bridge = new RelayClientBridge(relay);
});
afterAll(async () => {
  await bridge.stop();
  await Promise.all(running.map(({ host }) => host.stop()));
  await Promise.all(running.map(({ session }) => session.dispose()));
  for (const { dir } of running.splice(0)) rmSync(dir, { recursive: true, force: true });
  await relay.stop();
});

const connectDevice = ({ dir }: Running): void => void new DeviceStore(dir).add(generateX25519().publicKey, "phone");

test.each<[string, (on: Running) => Promise<unknown>]>([
  [
    "the app's own host, over loopback",
    async ({ host, token }) => {
      const headers = { authorization: `Bearer ${token}` };
      return (await fetch(`http://127.0.0.1:${host.port}/v1/pair`, { method: "POST", headers })).json();
    },
  ],
  ["a host that runs as a service, over host.sock", ({ dir }) => requestControl(dir, { op: "pair-open" })],
])("a device's invite of %s asks for the digits, the first device's too", async (_, open) => {
  const a = await start("device");
  expect(new DeviceStore(a.dir).list()).toEqual([]);
  expect(await open(a)).toMatchObject({ state: "pending", offer: { asks: true } });
  expect(new PairingStore(a.dir).read()?.unasked).toBeUndefined();
  // From then on the host knows that an app uses it.
  expect(new DeviceStore(a.dir).appUses()).toBe(true);
  connectDevice(a);
  expect(await open(a)).toMatchObject({ state: "pending", offer: { asks: true } });
  expect(new PairingStore(a.dir).read()?.unasked).toBeUndefined();
});

test("an invite opened in the app asks for the digits while another invite is open", async () => {
  const a = await start("open", true);
  await relay.answers.next();
  const web = await openWsClient(a.host.url, a.token);
  web.socket.send(HELLO);
  await web.reader.line();
  const app = await client(a.session);
  try {
    // The app's page asked for an invite for itself, and nothing uses it.
    await app.request("page", true, true);
    await app.until((value) => field(value, "link") !== undefined);
    const devices = new DeviceStore(a.dir);
    expect([devices.count(), await membersOf(a)]).toEqual([0, []]);
    const { url } = await appOffer(a.dir);
    expect(new PairingStore(a.dir).read()?.unasked).toBeUndefined();
    expect([devices.count(), await membersOf(a)]).toEqual([0, []]);
    const { hostId, noiseStaticPub, linkSecret } = parsePairingUrl(url);
    const phone = generateX25519();
    const { link, reader } = await openE2eeClient(a.host.e2ee?.url ?? "", {
      hostId,
      staticKey: rawStaticKey(phone),
      remoteStatic: noiseStaticPub,
      pairing: { mode: "link", linkSecret, name: "phone", wait: true },
    });
    expect(new TextDecoder().decode(await reader.line())).toContain("waiting");
    expect(devices.has(phone.publicKey)).toBe(false);
    await ownerLetsIn(a.dir, link.handshakeHash);
    expect(devices.has(phone.publicKey)).toBe(true);
    link.close();
  } finally {
    await app.close();
    web.socket.close();
  }
});

interface Joining {
  /** The digits it shows when the inviting side asks for them; none when it came in without. */
  readonly digits?: string;
  readonly joined: Promise<unknown>;
}

/** The installer's own command on a new machine, whose output is all a person sees there: its input is the installer. */
async function joinsByCommand(link: string, name: string): Promise<Joining> {
  const { dir } = await start(name);
  const args = ["mesh", "join", link, "--yes", "--name", name, "--relay", bridge.url, "--state-dir", dir];
  const child = Bun.spawn([process.execPath, CLI, ...args], { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const shown = Promise.withResolvers<string | undefined>();
  const listen = async (): Promise<void> => {
    let said = "";
    for await (const chunk of child.stdout) {
      said += Buffer.from(chunk).toString();
      const digits = /This machine shows (\d{3} \d{3})\./.exec(said)?.[1];
      if (digits !== undefined) shown.resolve(digits);
    }
    shown.resolve(undefined);
    expect(await child.exited).toBe(0);
  };
  const joined = listen();
  const digits = await shown.promise;
  return digits === undefined ? { joined } : { digits, joined };
}

/** The desktop app on a new machine, which asks its own host over loopback and reads the digits there. */
async function joinsByApp(link: string, name: string): Promise<Joining> {
  const { host, token } = await start(name);
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  fragment.set("r", relayWebSocketUrl(bridge.url));
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const route = `http://127.0.0.1:${host.port}/v1/mesh/join`;
  const body = JSON.stringify({ link: `${link.split("#")[0]}#${fragment.toString()}`, name, digits: true });
  let over = false;
  const joined = fetch(route, { method: "POST", headers, body }).then(async (answer) => {
    over = true;
    expect(await answer.json()).toMatchObject({ meshId: expect.any(String) });
    expect(await (await fetch(route, { headers })).json()).toEqual({ digits: null });
    return undefined;
  });
  const read = async (): Promise<string | undefined> => {
    if (over) return undefined;
    const { digits } = Object(await (await fetch(route, { headers })).json());
    return typeof digits === "string" ? digits : read();
  };
  const digits = await read();
  return digits === undefined ? { joined } : { digits, joined };
}

const membersOf = async ({ dir }: Running): Promise<readonly string[]> =>
  (Object(await requestControl(dir, { op: "mesh-status" })).members ?? []).map(({ name }: { name: string }) => name);

test.each([
  ["the one-line command", false, joinsByCommand],
  ["Add this computer", true, joinsByApp],
] as const)("a machine's invite of %s asks for the digits, the first machine's too", async (_, own, joins) => {
  const a = await start("machine", true);
  await relay.answers.next();
  // The host serves the documents from its first client on.
  const web = await openWsClient(a.host.url, a.token);
  web.socket.send(HELLO);
  await web.reader.line();
  const app = await client(a.session);
  const invite = async (request: string): Promise<string> => {
    await app.request(request, false, own);
    const answered = (value: Parameters<typeof field>[0]): boolean =>
      field(value, "request") === request && field(value, "link") !== undefined;
    return String(field(await app.until(answered), "link"));
  };
  try {
    const links: string[] = [];
    const digits: string[] = [];
    // One after the other: nothing is saved here as the first one comes.
    const letIn = async (name: string): Promise<void> => {
      links.push(await invite(`for-${name}`));
      const machine = await joins(links.at(-1) ?? "", name);
      expect(machine.digits).toMatch(/^\d{3} \d{3}$/);
      expect(await membersOf(a)).not.toContain(name);
      const { nonce } = Object(await requestControl(a.dir, { op: "mesh-pending" }));
      await requestControl(a.dir, { op: "mesh-approve", nonce, approve: true, code: machine.digits });
      await machine.joined;
      expect(await membersOf(a)).toContain(name);
      expect(a.logs).toContain(`control: approved "${name}" over host.sock`);
      digits.push(machine.digits ?? "");
    };
    await letIn("first");
    expect(new DeviceStore(a.dir).appUses()).toBe(true);
    await letIn("second");
    expect(a.logs.filter((line) => line.includes("nobody was asked"))).toEqual([]);
    // The system's log has who came in, and nothing that lets anybody in.
    expect(a.system.map((line) => /name="(.*)"$/.exec(line)?.[1])).toEqual(["first", "second"]);
    const secrets = links.map((link) => new URLSearchParams(new URL(link).hash.slice(1)).get("p") ?? "");
    expect(secrets.map((secret) => secret.length)).toEqual([43, 43]);
    const written = a.system.join("\n");
    for (const secret of [...secrets, ...digits, ...digits.map((code) => code.replace(" ", "")), a.token, "pair#"])
      expect(written).not.toContain(secret);
  } finally {
    await app.close();
    web.socket.close();
  }
});

test("a script's device invite is refused once an app uses the host, before that app is in any record", async () => {
  const a = await start("app", true);
  await relay.answers.next();
  const auto = () => requestControl(a.dir, { op: "pair", auto: true, link: { relay: bridge.url } });
  await auto();
  new DeviceStore(a.dir).noteApp();
  expect(new DeviceStore(a.dir).list()).toEqual([]);
  await expect(auto()).rejects.toThrow("the Doriterm app uses this host");
});

test("a script's device invite is refused once something is connected, its machine invite never asks", async () => {
  const a = await start("script", true);
  await relay.answers.next();
  const link = { relay: bridge.url };
  await requestControl(a.dir, { op: "pair", auto: true, link });
  expect(new PairingStore(a.dir).read()?.unasked).toBe("script-device");
  connectDevice(a);
  await expect(requestControl(a.dir, { op: "pair", auto: true, link })).rejects.toThrow("a device is paired");
  const { file } = inviteFileFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: true, link }));
  const machine = await joinsByCommand(readFileSync(file, "utf8").trim(), "server");
  await machine.joined;
  expect(machine.digits).toBeUndefined();
  expect(a.logs).toContain('mesh: nobody was asked about "server" (script-machine)');
});
