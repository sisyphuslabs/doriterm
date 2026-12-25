import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MESH_STATUS_DOC, RELAY_USAGE_DOC } from "@doriface/protocol";
import { startHost, type Host } from "../host.ts";
import { generateToken } from "../auth.ts";
import { FakeRelay } from "../testing/fake-relay.ts";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "../testing/hc-session.ts";
import { openWsClient } from "../testing/ws-client.ts";

const CLI = join(import.meta.dir, "..", "cli.ts");
let relay: FakeRelay;
let session: HcSession;
let host: Host;
let stateDir: string;
let stopped: Promise<void>;
let token: string;

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-final-close-"));
  relay = new FakeRelay();
  session = createHcSession("doriface-final-close");
  const stop = Promise.withResolvers<void>();
  stopped = stop.promise;
  token = generateToken();
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    relay: { url: relay.url },
    log: (line) => {
      if (line.startsWith("relay: uplink stopped")) stop.resolve();
    },
  });
  await relay.answers.next();
}, 30_000);

afterEach(async () => {
  await host.stop();
  await relay.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

async function pairOutput(): Promise<string> {
  const file = join(stateDir, "link.txt");
  const args = ["pair", "--auto", "--out", file, "--no-qr", "--state-dir", stateDir];
  const proc = Bun.spawn([process.execPath, CLI, ...args], { stdout: "pipe", stderr: "pipe" });
  const stdout = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error(`pair failed: ${stdout}`);
  return readFileSync(file, "utf8");
}

test("after the relay closes the uplink with final 4409, pair reports no relay slot", async () => {
  relay.dropUplink(4409);
  await stopped;
  expect(await pairOutput()).toContain("(no relay slot: pair with the link or QR code)");
}, 30_000);

test("a replacement refused before its first loopback pipe reports the stopped uplink without a committed mesh", async () => {
  relay.dropUplink(4409);
  await stopped;
  const client = await openWsClient(host.url, token);
  try {
    client.socket.send(HELLO);
    await client.reader.line();
    await host.meshStatusSettled();
    const readDoc = async (name: string) => {
      client.socket.send(rpcFrame(1, "doc.get", { name }));
      return JSON.parse(new TextDecoder().decode((await client.reader.frame()).subarray(9))).result.value;
    };
    expect(await readDoc(MESH_STATUS_DOC)).toBeNull();
    expect(await readDoc(RELAY_USAGE_DOC)).toMatchObject({ uplink: { state: "stopped" } });
  } finally {
    client.socket.close();
  }
});
