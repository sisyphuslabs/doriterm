import {
  agentPairingCode,
  base64urlEncode,
  CloseCode,
  generateX25519,
  parsePairingLink,
  rawStaticKey,
  SessionKind,
  type Stream,
} from "@doriface/crypto";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "../../host/src/auth.ts";
import { type Host, startHost } from "../../host/src/host.ts";
import { requestControl } from "../../host/src/control.ts";
import { DeviceStore } from "../../host/src/state/devices.ts";
import { loadHostIdentity } from "../../host/src/state/host-keys.ts";
import { McpSwitch } from "../../host/src/state/mcp-switch.ts";
import { type E2eeClient, openE2eeClient } from "../../host/src/testing/e2ee-client.ts";
import { createHcSession, HELLO, type HcSession } from "../../host/src/testing/hc-session.ts";
import { createHostOwner } from "../src/main/host-owner.ts";

const token = generateToken();
let stateDir: string;
let session: HcSession;
let host: Host;
const clients: E2eeClient[] = [];

beforeEach(async () => {
  stateDir = realpathSync(mkdtempSync(join(tmpdir(), "dh-mcp-client-")));
  new McpSwitch(stateDir).setEnabled(true);
  session = createHcSession("doriface-mcp-client");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    lanListen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    log: () => undefined,
  });
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.link.close();
  await host.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

async function dial(options: Partial<Parameters<typeof openE2eeClient>[1]>, key = generateX25519()) {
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

// "Connect an MCP client" and the "AI agent" tab ask the shell for this offer; the shell asks the host it runs, or the
// host that runs as a service.
test.each(["the host the app runs", "a host running as a service"])(
  "an assistant paired from the app reads terminals over MCP and does nothing else: %s",
  async (route) => {
    const owner = createHostOwner({
      command: { file: "never-started", args: [] },
      runningEndpoint: () => (route === "the host the app runs" ? { url: host.url, token } : undefined),
      stateDir: () => stateDir,
      startWithoutOffer: () => Promise.reject(new Error("a host is running already")),
    });
    const answer = await owner.pairOffer("open-agent");
    if (answer.state !== "pending") throw new Error(`no offer: ${JSON.stringify(answer)}`);
    expect(answer.offer.mcp).toEqual(["read"]);
    // The page says from this how far the host's "read" reaches.
    expect(answer.offer.mcpScopes).toContain("machines");

    const key = generateX25519();
    const { linkSecret } = parsePairingLink(answer.offer.link);
    const pairing = await dial({ pairing: { mode: "link", linkSecret, name: "assistant" } }, key);
    pairing.link.send(HELLO);
    const waiting = Object(await requestControl(stateDir, { op: "mesh-pending" }));
    await requestControl(stateDir, {
      op: "mesh-approve",
      nonce: waiting.nonce,
      approve: true,
      code: agentPairingCode(pairing.link.handshakeHash),
    });
    expect(JSON.parse(new TextDecoder().decode(await pairing.reader.line()))).toHaveProperty("result");
    expect(pairing.link.kind).not.toBe(SessionKind.Session);
    expect(await pairing.closed).toBe(1000);
    expect(new DeviceStore(stateDir).scopes(base64urlEncode(key.publicKey))).toEqual(["read"]);

    const { link, reader } = await dial({ stream: "mcp" }, key);
    const call = async (id: number, args: readonly string[]) => {
      const params = {
        name: "doriterm",
        arguments: { args },
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      };
      link.send(new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`));
      return JSON.parse(new TextDecoder().decode(await reader.line())).result;
    };
    expect((await call(1, ["ls"])).isError).not.toBe(true);
    expect((await call(2, ["exec", "true"])).structuredContent.message).toContain("needs the act scope");
    expect((await call(3, ["mesh", "invite", "machine"])).structuredContent.message).toContain("needs the mesh scope");

    const streams: readonly (Stream | undefined)[] = [undefined, "hc", "push", "roster"];
    const refusals = await Promise.all(
      streams.map((stream) =>
        dial(stream === undefined ? {} : { stream }, key).then(
          () => "opened",
          (error: unknown) => Object(error).code,
        ),
      ),
    );
    expect(refusals).toEqual(streams.map(() => CloseCode.UnknownDevice));
  },
);
