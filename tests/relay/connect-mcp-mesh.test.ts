import { base64urlEncode } from "@doriface/crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../../apps/host/src/state/devices.ts";
import { KnownHosts, loadDeviceKey } from "../../apps/host/src/state/known-hosts.ts";
import { MeshStore } from "../../apps/host/src/state/mesh.ts";
import { type ConnectRun, HOST_CLI, runConnect } from "./support/connect-cli.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import { within } from "./support/watch.ts";

const scratch = mkdtempSync(join(tmpdir(), "mcp-mesh-"));
let mesh: Mesh | undefined;
const clients: ConnectRun[] = [];

function start(relay: string, hostId: string) {
  const run = runConnect(scratch, relay, hostId, "--mcp");
  clients.push(run);
  return run;
}
async function call(run: ConnectRun, id: number, args: string[]) {
  const params = {
    _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
    name: "doriterm",
    arguments: { args },
  };
  await run.write(
    new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params }) + "\n"),
  );
  const reply = JSON.parse(new TextDecoder().decode(await within(run.reader.line(), "MCP reply", 20000)));
  expect(reply.id).toBe(id);
  return reply;
}
async function enroll(hostId: string) {
  const child = Bun.spawn([process.execPath, HOST_CLI, "mcp", "join", hostId, "--state-dir", scratch], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, err] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  expect([code, err]).toEqual([0, ""]);
}

afterAll(async () => {
  for (const client of clients) client.kill("SIGKILL");
  await Promise.all(clients.map((client) => client.exited));
  rmSync(scratch, { recursive: true, force: true });
  const receipt = await mesh?.dispose();
  if (receipt) expect([receipt.alive, receipt.listening]).toEqual([[], []]);
}, TEARDOWN_MS);

scenario("MCP as a mesh client (#3772)", ["join", "sync"], () => {
  let run: ConnectRun;
  let inFlight: string;
  const command = ["exec", "--on", "b", "--", "printf", "still-here"];
  // All checks share one failure. Only this fixture owns the two hosts and kills A.
  beforeAll(async () => {
    const hosts = await startMesh({ names: ["a", "b"] });
    mesh = hosts;
    await hosts.join("a", "b");
    await untilFullMesh(hosts, ["a", "b"]);
    const a = hosts.host("a");
    const b = hosts.host("b");
    const relayUrl = hosts.relay?.url ?? "";
    const device = loadDeviceKey(scratch);
    new DeviceStore(a.stateDir).add(device.publicKey, "assistant");
    new KnownHosts(scratch).add({ hostId: a.hostId, hostKey: identityOf(a).noise.publicKey, relayUrl });
    expect((await a.cli("mcp", "on")).exit).toBe(0);
    expect((await b.cli("mcp", "on")).exit).toBe(0);
    await enroll(a.hostId);
    const roster = new MeshStore(b.stateDir, { log() {} });
    await hosts.until(
      "B admits the client",
      () => roster.authorizeIndex()?.client(base64urlEncode(device.publicKey)) !== undefined,
    );
    run = start(relayUrl, a.hostId);
    expect((await call(run, 1, ["host", "status"])).result.structuredContent.hostId).toBe(a.hostId);
    expect((await call(run, 2, command)).result.structuredContent.stdout).toBe("still-here");
    // Hold an actual B process at a barrier. It can complete only after A has died.
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Response>();
    const barrier = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        started.resolve();
        return release.promise;
      },
    });
    const program = `const r = await fetch("${barrier.url}"); process.stdout.write(await r.text())`;
    const running = call(run, 20, ["exec", "--on", "b", "--", process.execPath, "-e", program]);
    try {
      await within(
        Promise.race([
          started.promise,
          running.then(() => {
            throw new Error("B exited before the barrier");
          }),
        ]),
        "B running",
      );
      process.kill(a.pid(), "SIGKILL");
      await a.stop();
      release.resolve(new Response("finished-on-b"));
      inFlight = (await running).result.structuredContent.stdout;
    } finally {
      release.resolve(new Response("aborted"));
      await barrier.stop(true);
    }
  }, 180_000);
  test("killing A leaves the in-flight command and the next B call on the same stdio", async () => {
    expect(inFlight).toBe("finished-on-b");
    expect((await call(run, 3, command)).result.structuredContent.stdout).toBe("still-here");
  });
  test("cold start and roster refresh use B while A stays down", async () => {
    if (!mesh?.relay) throw new Error("missing mesh");
    const b = mesh.host("b");
    const cold = start(mesh.relay.url, mesh.host("a").hostId);
    expect((await call(cold, 4, ["--on", b.hostId, "host", "status"])).result.structuredContent.hostId).toBe(b.hostId);
    await enroll(b.hostId);
  });
  test("B refuses access when disabled and a later call reconnects after enable", async () => {
    if (!mesh) throw new Error("missing mesh");
    const b = mesh.host("b");
    expect((await b.cli("mcp", "off")).exit).toBe(0);
    expect((await call(run, 5, command)).error.code).toBe(-32001);
    expect((await b.cli("mcp", "on")).exit).toBe(0);
    expect((await call(run, 6, command)).result.structuredContent.stdout).toBe("still-here");
  });
});
