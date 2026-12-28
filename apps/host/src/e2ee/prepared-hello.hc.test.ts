import { HELLO_REQUEST_LINE } from "@doriface/client";
import {
  type ByteLink,
  CloseCode,
  generateX25519,
  HANDSHAKE_TIMEOUT_MS,
  rawStaticKey,
  secureLink,
} from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "../auth.ts";
import { type Host, startHost } from "../host.ts";
import { DeviceStore } from "../state/devices.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { openE2eeClient } from "../testing/e2ee-client.ts";
import { createHcSession, type HcSession, rpcFrame } from "../testing/hc-session.ts";

setDefaultTimeout(2 * HANDSHAKE_TIMEOUT_MS);
const HELLO = new TextEncoder().encode(HELLO_REQUEST_LINE);
const device = generateX25519();
let dir: string;
let stateDir: string;
let session: HcSession;
let host: Host;

/** What each `hc connect` of the host was given to send to the core, by child. */
const given = (): readonly string[] =>
  readdirSync(join(dir, "given")).map((name) => readFileSync(join(dir, "given", name), "latin1"));

/** A call that names itself wherever it arrives. */
const MARKED = "never.sent";
/** How many children the host has started for the core, and those that were given {@link MARKED}. */
const core = () => ({ children: given().length, marked: given().filter((text) => text.includes(MARKED)).length });

/** Every file the host keeps, with its content. */
const stored = (): readonly string[] =>
  readdirSync(stateDir, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(stateDir, name)).isFile())
    .toSorted()
    .map((name) => `${name}: ${readFileSync(join(stateDir, name), "latin1")}`);

const target = () => {
  const { hostId, noise } = loadHostIdentity(stateDir);
  return { hostId, staticKey: rawStaticKey(device), remoteStatic: noise.publicKey };
};

const url = (): string => {
  if (host.e2ee === undefined) throw new Error("the host has no e2ee endpoint");
  return host.e2ee.url;
};

/** The first message a client of `device` sends, as somebody on the way would record it. */
async function recorded(early: Uint8Array = HELLO): Promise<Uint8Array> {
  const first = Promise.withResolvers<Uint8Array>();
  const nobody = new AbortController();
  const link: ByteLink = {
    send: (bytes) => first.resolve(bytes),
    onData: () => () => undefined,
    onClose: (listener) => {
      nobody.signal.addEventListener("abort", () => listener(undefined));
      return () => undefined;
    },
    close: () => undefined,
  };
  const dialing = secureLink(link, { role: "initiator", ...target(), early }).catch(() => undefined);
  const bytes = await first.promise;
  nobody.abort();
  await dialing;
  return bytes;
}

/**
 * Sends a recorded first message on a socket of its own, then something no holder of the keys would send, which ends it.
 * What the host sent until then: message 2, and the hello's answer behind it if it was there already.
 */
async function replayed(message: Uint8Array): Promise<{ readonly parts: number; readonly code: number }> {
  const socket = new WebSocket(url());
  socket.binaryType = "arraybuffer";
  let parts = 0;
  socket.addEventListener("message", () => {
    parts += 1;
    if (parts === 1) socket.send(new Uint8Array(64));
  });
  socket.addEventListener("open", () => socket.send(message));
  const code = await new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
  return { parts, code };
}

const open = () => openE2eeClient(url(), { ...target(), early: HELLO });
type Client = Awaited<ReturnType<typeof open>>;

/** The answer to a client's hello, and to a call it sent right behind it. */
async function used(client: Client): Promise<{ readonly hello: unknown; readonly call: string }> {
  client.link.send(rpcFrame(1, "terminal.list"));
  const hello: unknown = JSON.parse(new TextDecoder().decode(await client.reader.line())).result;
  return { hello, call: new TextDecoder().decode(await client.reader.frame()) };
}

async function closed(client: Client): Promise<void> {
  client.link.close();
  await client.closed;
}

/** One client has come and gone, and the host has the core's answer ready for the next one. */
async function warm(): Promise<void> {
  const client = await open();
  await used(client);
  await closed(client);
  const message = await recorded();
  const until = Date.now() + HANDSHAKE_TIMEOUT_MS;
  // oxlint-disable-next-line no-await-in-loop -- asks again until the host's own connection has its answer
  while ((await replayed(message)).parts < 2) if (Date.now() > until) throw new Error("no answer was ever ready");
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "dh-prepared-"));
  stateDir = join(dir, "state");
  mkdirSync(stateDir, { mode: 0o700 });
  mkdirSync(join(dir, "given"));
  session = createHcSession("doriface-prepared-test");
  const hc = join(dir, "hc");
  // The core, with what goes in written down; once "changed" exists, its answer to a hello names another version.
  writeFileSync(
    hc,
    `#!/bin/sh
[ "$1" = connect ] || exec '${session.hc}' "$@"
answer() { IFS= read -r line; [ -e '${dir}/changed' ] && line=$(printf '%s' "$line" | sed 's/"version":"/&9/'); printf '%s\\n' "$line"; exec cat; }
tee '${dir}'/given/$$ | '${session.hc}' "$@" | answer
`,
    { mode: 0o755 },
  );
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc,
    session: session.name,
    env: session.env,
    stateDir,
    log: () => undefined,
  });
  new DeviceStore(stateDir).add(device.publicKey, "test phone");
});

afterEach(async () => {
  await host.stop();
  await session.dispose();
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("a first message on its way to a real core (#1271)", () => {
  test("THE SAME RECORDED REQUEST SENT TWICE changes nothing and reaches no core", async () => {
    await warm();
    const message = await recorded();
    const before = { core: core(), stored: stored() };
    const first = await replayed(message);
    const second = await replayed(message);
    expect([first, second]).toEqual([
      { parts: 2, code: CloseCode.CryptoFailure },
      { parts: 2, code: CloseCode.CryptoFailure },
    ]);
    expect({ core: core(), stored: stored() }).toEqual(before);
  });

  test("anything but the hello waits for the confirmation, and reaches no core without it", async () => {
    await warm();
    const before = core();
    const call = new TextEncoder().encode(`{"jsonrpc":"2.0","id":7,"method":"${MARKED}"}\n`);
    const others = await Promise.all([call, new Uint8Array(), Buffer.concat([HELLO, call])].map(recorded));
    const alone = { parts: 1, code: CloseCode.CryptoFailure };
    expect(await Promise.all(others.map(replayed))).toEqual([alone, alone, alone]);
    expect(core()).toEqual(before);
  });

  test("a device that was removed gets nothing at all", async () => {
    await warm();
    const message = await recorded();
    const devices = new DeviceStore(stateDir);
    for (const { clientStaticPub } of devices.list()) devices.revoke(clientStaticPub);
    const before = core();
    expect(await replayed(message)).toEqual({ parts: 0, code: CloseCode.UnknownDevice });
    expect(core()).toEqual(before);
  });

  test("a host nobody uses starts no core for it", async () => {
    expect(await replayed(await recorded())).toEqual({ parts: 1, code: CloseCode.CryptoFailure });
    expect(given()).toEqual([]);
  });

  test("a client is answered once, with what the core answers, and its call goes through", async () => {
    const cold = await open();
    const { hello } = await used(cold);
    await closed(cold);
    await warm();
    const clients = await Promise.all([open(), open(), open()]);
    for (const answered of await Promise.all(clients.map(used))) {
      expect(answered.hello).toEqual(hello);
      expect(answered.call).toContain('"id":1');
    }
    await Promise.all(clients.map(closed));
  });

  test("of two different first messages of one page, the confirmed one is the session and the other leaves nothing", async () => {
    await warm();
    const before = { given: given().length, stored: stored() };
    const [client, other] = await Promise.all([open(), recorded().then(replayed)]);
    expect(other.code).toBe(CloseCode.CryptoFailure);
    expect((await used(client)).call).toContain('"id":1');
    expect({ given: given().length, stored: stored() }).toEqual({ ...before, given: before.given + 1 });
    await closed(client);
  });

  test("a core that was replaced gets no call of a client that was told the old one's answer; the next client gets the new", async () => {
    await warm();
    writeFileSync(join(dir, "changed"), "");
    const client = await open();
    client.link.send(rpcFrame(1, MARKED));
    expect(await client.closed).toBe(CloseCode.StaleHello);
    expect(core().marked).toBe(0);
    const next = await open();
    const { hello, call } = await used(next);
    expect(JSON.stringify(hello)).toContain('"version":"9');
    expect(call).toContain('"id":1');
    await closed(next);
  });
});
