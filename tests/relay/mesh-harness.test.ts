import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lookupPairSlot, PairLookupError } from "@doriface/relay-client";
import { join } from "node:path";
import { HOST_NAMES, type Mesh, type Receipt, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { isAlive, signalAll } from "./support/mesh/processes.ts";
import { testIp } from "./support/probe.ts";
import { inOrder } from "./support/sequential.ts";
import { appOffer } from "../../apps/host/src/testing/app-offer.ts";

let mesh: Mesh | undefined;
let receipt: Receipt | undefined;

const started = (): Mesh => {
  if (mesh === undefined) throw new Error("setup failed");
  return mesh;
};

beforeAll(async () => {
  mesh = await startMesh();
}, 180_000);

afterAll(async () => {
  if (receipt === undefined) await mesh?.dispose();
}, TEARDOWN_MS);

/** One pairing-slot lookup through `relayUrl`, on a fresh connection so a tap sees (and stamps) every request. */
const lookup = (relayUrl: string, code: string, ip?: string): Promise<string | number | undefined> =>
  lookupPairSlot({
    relayUrl,
    code,
    fetch: (url) =>
      fetch(url, { headers: { connection: "close", ...(ip === undefined ? {} : { "cf-connecting-ip": ip }) } }),
  }).then(
    (record) => record?.hostId,
    (error: unknown) => (error instanceof PairLookupError ? error.status : undefined),
  );

describe("the four-host relay harness, before any mesh command exists", () => {
  test("a, b, c and d are separate processes with their own state dirs, hc sessions and host ids", () => {
    const { hosts } = started();
    expect(hosts.map((host) => host.name)).toEqual([...HOST_NAMES]);
    for (const key of ["hostId", "stateDir", "sessionDir"] as const) {
      expect(new Set(hosts.map((host) => host[key])).size).toBe(HOST_NAMES.length);
    }
    expect(new Set(hosts.map((host) => host.pid())).size).toBe(HOST_NAMES.length);
    expect(hosts.every((host) => host.pid() !== process.pid)).toBe(true);
  });

  test("each host's own hc core answers as that host's session, so no core is shared", async () => {
    const running = started();
    const answers = await Promise.all(
      running.hosts.map(async (host) => {
        const result = await (await running.core(host.name)).call("machine.exec", { line: "echo $HC_SESSION" });
        return Buffer.from(result.stdout, "base64").toString("utf8").trim();
      }),
    );
    expect(answers).toEqual(running.hosts.map((host) => host.session.name));
  });

  test("the relay counts all four taps as one source: the per-source lookup quota (3) is spent across them", async () => {
    const running = started();
    const a = running.host("a");
    const { code } = await appOffer(a.stateDir);
    const answers = await inOrder(running.hosts, (host) => lookup(host.tap?.url ?? "", code));
    expect(answers).toEqual([a.hostId, a.hostId, a.hostId, 429]);
    expect(await lookup(running.relay?.url ?? "", code, testIp())).toBe(a.hostId);
  }, 60_000);

  test("cutting one host's tap partitions that host alone, and healing brings its uplink back", async () => {
    const running = started();
    const a = running.host("a");
    const tapA = a.tap;
    if (tapA === undefined) throw new Error("a has no tap");
    const others = running.hosts.filter((host) => host.name !== "a");
    const openBefore = others.map((host) => host.tap?.open());
    const closed = a.nextLog(/relay: uplink closed/, "a's uplink closing");
    tapA.cut();
    await closed;
    await running.until("a's tap has no connection left", () => tapA.open() === 0);
    expect(others.map((host) => host.tap?.open())).toEqual(openBefore);
    const back = a.nextLog(/relay: connected/, "a's uplink coming back", 60_000);
    tapA.heal();
    await back;
    expect(tapA.open()).toBeGreaterThan(0);
  }, 120_000);

  test("teardown leaves no process of any kind behind, and no tap listening", async () => {
    receipt = await started().dispose();
    const kinds = Object.groupBy(receipt.owned, (own) => own.kind);
    const counts = Object.entries(kinds).map(([kind, list]) => `${kind}=${list?.length ?? 0}`);
    console.log(
      `teardown receipt: ${counts.join(" ")} alive=${receipt.alive.length} listening=${receipt.listening.length}`,
    );
    for (const kind of ["host", "hc-core", "hc-connect", "relay"] as const)
      expect(kinds[kind]?.length ?? 0).toBeGreaterThan(0);
    expect(receipt.alive).toEqual([]);
    expect(receipt.listening).toEqual([]);
  }, 60_000);
});

/** The first line `stream` yields. */
async function firstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    text += decoder.decode(chunk, { stream: true });
    if (text.includes("\n")) return text;
  }
  throw new Error(`the mesh process ended before it started: ${text}`);
}

describe("the harness ended by a signal", () => {
  test("SIGTERM to a process running a mesh leaves none of its hosts, hc cores or relay processes alive", async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "support/mesh/interrupted-mesh.ts")], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    });
    const text = await firstLine(child.stdout);
    const owned: unknown = JSON.parse(text.slice(0, text.indexOf("\n")));
    if (!Array.isArray(owned)) throw new Error(`not a pid list: ${text}`);
    const pids = owned.filter((pid): pid is number => typeof pid === "number");
    expect(pids.length).toBeGreaterThan(3);
    child.kill("SIGTERM");
    await child.exited;
    const survivors = pids.filter(isAlive);
    // A red run leaves no core behind for the next file: whatever survived is ended before the assertion.
    signalAll(survivors, "SIGKILL");
    expect(survivors).toEqual([]);
  }, 180_000);
});
