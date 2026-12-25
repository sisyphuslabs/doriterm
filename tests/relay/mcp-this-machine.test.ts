import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../../apps/host/src/state/devices.ts";
import { KnownHosts, loadDeviceKey } from "../../apps/host/src/state/known-hosts.ts";
import type { Scope } from "../../apps/host/src/state/scopes.ts";
import { type ConnectRun, runConnect } from "./support/connect-cli.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import { within } from "./support/watch.ts";

const scratch = mkdtempSync(join(tmpdir(), "mcp-here-"));
let mesh: Mesh | undefined;
const clients: ConnectRun[] = [];

afterAll(async () => {
  for (const client of clients) client.kill("SIGKILL");
  await Promise.all(clients.map((client) => client.exited));
  rmSync(scratch, { recursive: true, force: true });
  const receipt = await mesh?.dispose();
  if (receipt) expect([receipt.alive, receipt.listening]).toEqual([[], []]);
}, TEARDOWN_MS);

/** An assistant paired with host a for `scopes`, as a command that runs one Doriterm command. */
async function assistant(name: string, scopes: readonly Scope[]) {
  if (mesh === undefined) throw new Error("no mesh");
  const a = mesh.host("a");
  const state = join(scratch, name);
  const relayUrl = mesh.relay?.url ?? "";
  new DeviceStore(a.stateDir).add(loadDeviceKey(state).publicKey, name, undefined, scopes);
  new KnownHosts(state).add({ hostId: a.hostId, hostKey: identityOf(a).noise.publicKey, relayUrl });
  const run = runConnect(state, relayUrl, a.hostId, "--mcp");
  clients.push(run);
  let id = 0;
  return async (...args: string[]) => {
    const params = {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      name: "doriterm",
      arguments: { args },
    };
    const request = { jsonrpc: "2.0", id: ++id, method: "tools/call", params };
    await run.write(new TextEncoder().encode(`${JSON.stringify(request)}\n`));
    return JSON.parse(new TextDecoder().decode(await within(run.reader.line(), "MCP reply", 20_000))).result
      .structuredContent;
  };
}

// The same as apps/host/src/session-machines.hc.test.ts asks of a machine a person added, here of a mesh member.
scenario("an MCP session without the machines scope, on a host in a mesh", ["join", "sync"], () => {
  let far = "";
  beforeAll(async () => {
    const hosts = await startMesh({ names: ["a", "b"] });
    mesh = hosts;
    await hosts.join("a", "b");
    await untilFullMesh(hosts, ["a", "b"]);
    expect((await hosts.host("a").cli("mcp", "on")).exit).toBe(0);
    const all = await assistant("all", ["read", "act", "machines"]);
    const started = await all("run", "--bg", "--on", "b", "--name", "theirs", "sh", "-c", "echo far-screen; read x");
    far = JSON.parse(started.stdout).address;
    expect(far).toStartWith("b/");
    expect((await all("read", far)).stdout).toContain("far-screen");
  });

  test("sees and reaches nothing of the member", async () => {
    const ask = await assistant("reader", ["read", "files", "act"]);
    expect((await ask("ls")).stdout).not.toContain("theirs");
    const { machines } = JSON.parse((await ask("machine", "ls")).stdout);
    expect(machines).toEqual([{ name: "b", state: "connected", temporary: false, version: expect.any(String) }]);
    const commands = [
      ["read", far],
      ["get", far],
      ["wait", far, "--timeout", "1"],
      ["file", "read", "--on", "b", "/etc/hostname"],
      ["exec", "--on", "b", "true"],
      ["send", far, "x"],
    ];
    for (const command of commands) {
      // oxlint-disable-next-line no-await-in-loop -- one command after another on one session
      const { kind, message } = await ask(...command);
      expect([command[0], kind, message]).toEqual([
        command[0],
        "refused",
        expect.stringContaining("needs the machines scope"),
      ]);
    }
  });
});
