import { HcConnection } from "@doriface/client";
import { generateX25519, rawStaticKey, type SecureSession, secureLink } from "@doriface/crypto";
import { connectRelayClient, type WebSocketLink } from "@doriface/relay-client";
import { afterAll, afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { sendFiles } from "../../apps/web/src/terminal/file-send.ts";
import { seedDevices } from "./support/mesh/devices.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type MeshHost, startMeshHost } from "./support/mesh/mesh-host.ts";
import { type MeshRelay, startMeshRelay } from "./support/mesh/relay-front.ts";
import { makeTap, type Tap } from "./support/mesh/tap.ts";
import { socketFrom, testIp } from "./support/probe.ts";
import { setUpOnce } from "./support/set-up-once.ts";
import { within } from "./support/watch.ts";

// #5063: a file the app sends to a terminal over the relay goes in pieces, so a drop does not lose it and a key does not
// wait behind it. The app's own sendFiles over a real relay, host and core.

const MIB = 1 << 20;
const BACK_MS = 30_000;

const phone = generateX25519();
let relay: MeshRelay | undefined;
let tap: Tap | undefined;
let host: MeshHost | undefined;
let terminal = "";

const running = () => {
  if (relay === undefined || tap === undefined || host === undefined) throw new Error("setup failed");
  return { relay, tap, host };
};
const dial = (): Promise<WebSocketLink> =>
  connectRelayClient({
    relayUrl: running().relay.url,
    hostId: running().host.hostId,
    createSocket: socketFrom(testIp()),
  });

interface Page {
  readonly secure: SecureSession;
  readonly connection: HcConnection;
}
const pages: Page[] = [];
async function openPage(): Promise<Page> {
  const secure = await secureLink(await dial(), {
    role: "initiator",
    hostId: running().host.hostId,
    staticKey: rawStaticKey(phone),
    remoteStatic: identityOf(running().host).noise.publicKey,
    recordBatching: true,
  });
  secure.allowResume();
  const page = { secure, connection: await HcConnection.open(secure) };
  pages.push(page);
  return page;
}

/** Runs `then` as the page makes its `count`-th call of `method`, or its first `terminal.put`. */
function atCall(method: string, count: number, then: () => void): void {
  let left = count;
  const log: string[] = [];
  log.push = (...made) => {
    for (const call of made)
      if (call === "terminal.put" || (call === method && (left -= 1) === 0)) queueMicrotask(then);
    return 0;
  };
  Reflect.set(globalThis, "__dorifaceRpcLog", log);
}

/** Cuts the host's connection for a moment; resolves once the page's session has noticed and the host is back. */
async function drop({ secure }: Page): Promise<void> {
  const gone = new Promise<void>((resolve) => secure.onDetached(() => resolve()));
  const back = running().host.nextLog(/relay: connected/, "the host's new uplink", BACK_MS);
  running().tap.cut();
  await within(gone, "the page's session detaching", BACK_MS);
  running().tap.heal();
  await back;
}

const contents = (size: number, seed: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length: size }, (_, at) => (at * 31 + (at >> 8) + seed) & 0xff);
const fileOf = (name: string, bytes: Uint8Array<ArrayBuffer>): File => new File([bytes], name);
const sha = (bytes: Uint8Array): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
/** Where the terminal's files are on its machine, the core's unfinished parts included. */
let folder = "";
const names = (): readonly string[] => readdirSync(folder);

setUpOnce(async () => {
  relay = await startMeshRelay();
  tap = makeTap(Number(new URL(relay.url).port), testIp());
  host = await startMeshHost({ name: "files", relayUrl: tap.url, tap });
  await host.stop();
  seedDevices(host, [{ key: phone.publicKey, name: "phone" }]);
  await host.start();
  const { connection } = await openPage();
  const ran = await connection.call("terminal.run", { argv: ["sh", "-c", "stty raw -echo; exec cat"], cwd: "/tmp" });
  terminal = ran.address;
  const [first = ""] = (await sendFiles(connection, terminal, [fileOf("first.bin", contents(9, 0))])).texts;
  folder = dirname(first);
}, 120_000);

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__dorifaceRpcLog");
  running().tap.heal();
  for (const { connection } of pages.splice(0)) connection.close();
});

afterAll(async () => {
  await host?.dispose();
  tap?.stop();
  await relay?.stop();
});

test("a file whose connection drops in the middle arrives whole, once", async () => {
  const page = await openPage();
  const bytes = contents(4 * MIB, 1);
  const dropped = new Promise<void>((resolve, reject) => {
    atCall("terminal.put_chunk", 3, () => void drop(page).then(resolve, reject));
  });
  const sent = sendFiles(page.connection, terminal, [fileOf("middle.bin", bytes)]);
  await dropped;
  await page.secure.resume(await dial());
  const { texts, refused } = await within(sent, "the file", BACK_MS);
  expect(refused).toEqual([]);
  expect(texts.map((path) => sha(readFileSync(path)))).toEqual([sha(bytes)]);
  expect(names().filter((name) => name.includes("middle"))).toEqual(["middle.bin"]);
});

test("a connection lost for good in the middle leaves nothing there, and the person is told that it was not sent", async () => {
  const page = await openPage();
  const lost = new Promise<void>((resolve, reject) => {
    atCall("terminal.put_chunk", 3, () => {
      void drop(page).then(() => {
        page.secure.abandon(new Error("could not resume the session"));
        return resolve();
      }, reject);
    });
  });
  const sent = sendFiles(page.connection, terminal, [fileOf("lost.bin", contents(4 * MIB, 2))]);
  await lost;
  expect((await sent).refused).toEqual(["lost.bin was not sent (could not resume the session)"]);
  expect(names().filter((name) => name.includes("lost"))).toEqual([]);
});

/** Sends a file whose connection drops under its last call, lets `then` decide how it goes on, and says what came of it. */
const lastCall = async (name: string, then: (page: Page) => Promise<void> | void) => {
  const page = await openPage();
  const dropped = new Promise<void>((resolve, reject) => {
    atCall("terminal.put_finish", 1, () => void drop(page).then(resolve, reject));
  });
  const sent = sendFiles(page.connection, terminal, [fileOf(name, contents(MIB, 3))]);
  await dropped;
  await then(page);
  return within(sent, name, BACK_MS);
};

test("a connection that drops under the last call brings its answer back", async () => {
  const resumed = await lastCall("resumed.bin", async ({ secure }) => secure.resume(await dial()));
  expect(resumed.texts).toHaveLength(1);
  expect(names().filter((name) => name.includes("resumed"))).toEqual(["resumed.bin"]);
});

test("a connection lost for good under the last call: the file may have arrived", async () => {
  const gone = await lastCall("gone.bin", ({ secure }) => secure.abandon(new Error("could not resume the session")));
  expect(gone.refused).toEqual([
    "The connection was interrupted while gone.bin was being sent. It may have arrived, so check before you send it again.",
  ]);
});

test("a key typed while two files of one name are sent waits behind no more than a piece; both arrive whole", async () => {
  const page = await openPage();
  const view = await page.connection.attach({ terminal, cols: 80, rows: 24 });
  const echoed = Promise.withResolvers<number>();
  view.onData((data) => {
    if (new TextDecoder().decode(data).includes("~")) echoed.resolve(running().tap.bytes());
  });
  const typedAt = Promise.withResolvers<number>();
  atCall("terminal.put_chunk", 1, () => {
    typedAt.resolve(running().tap.bytes());
    view.write("~");
  });
  const files = [contents(3 * MIB, 4), contents(3 * MIB, 5)];
  const sent = sendFiles(
    page.connection,
    terminal,
    files.map((bytes) => fileOf("same.bin", bytes)),
  );
  expect((await within(echoed.promise, "the echo", BACK_MS)) - (await typedAt.promise)).toBeLessThan(MIB);
  const { texts } = await within(sent, "both files", BACK_MS);
  expect(texts.map((path) => sha(readFileSync(path))).toSorted()).toEqual(files.map(sha).toSorted());
});

test("a page that closes while it sends leaves no part of the file on the machine", async () => {
  const page = await openPage();
  const parts = (): readonly string[] => names().filter((name) => name.startsWith("."));
  const seen = Promise.withResolvers<readonly string[]>();
  atCall("terminal.put_chunk", 3, () => {
    seen.resolve(parts());
    page.connection.close();
  });
  const sent = sendFiles(page.connection, terminal, [fileOf("closed.bin", contents(4 * MIB, 6))]);
  expect(await within(seen.promise, "the third piece", BACK_MS)).toHaveLength(1);
  await sent;
  const left = async (): Promise<void> => {
    if (parts().length === 0) return;
    await new Promise((resolve) => setImmediate(resolve));
    return left();
  };
  await within(left(), "the core removing the part", BACK_MS);
  expect(names().filter((name) => name.includes("closed"))).toEqual([]);
});
