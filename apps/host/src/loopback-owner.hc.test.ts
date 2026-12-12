import { MESH_APPROVAL_DOC, MESH_OFFER_DOC } from "@doriface/protocol";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateToken, SUBPROTOCOL } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";
import { openWsClient } from "./testing/ws-client.ts";

// The desktop app's self-approval writes `doriface-mesh-offer` and `doriface-mesh-approval` on its own computer's core
// over the loopback `/v1/hc`, with the per-launch token the app got by starting the host (#3258). Without that token,
// no page or process on this computer (another origin, a browser tab, a local program) reaches either document.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const token = generateToken();
let session: HcSession;
let host: Host;

const line = (id: number, method: string, params: Record<string, unknown>): Uint8Array =>
  encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);

/** A document as this computer's core holds it, read straight from the core, not through the host. */
async function onCore(name: string): Promise<unknown> {
  const direct = session.connect();
  await direct.write(line(1, "doc.get", { name }));
  const reply: unknown = JSON.parse(decoder.decode(await direct.reader.line()));
  direct.end();
  await direct.exited;
  const result = typeof reply === "object" && reply !== null ? Reflect.get(reply, "result") : undefined;
  return typeof result === "object" && result !== null ? Reflect.get(result, "value") : undefined;
}

/** The upgrade's answer when `protocols` are offered: the token travels only in the subprotocol list. */
const upgrade = (protocols: string): Promise<Response> =>
  fetch(`http://127.0.0.1:${host.port}/v1/hc`, {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64"),
      "sec-websocket-protocol": protocols,
      origin: "https://another-site.example",
    },
  });

/** Tries to write both documents as `presented` would: they go only once the socket opens, which a refusal prevents. */
async function tryWrites(presented: string): Promise<void> {
  const client = await openWsClient(host.url, presented);
  client.socket.send(line(0, "hello", {}));
  client.socket.send(line(1, "doc.set", { name: MESH_OFFER_DOC, value: { request: "x", client: true }, version: 0 }));
  client.socket.send(
    line(2, "doc.set", { name: MESH_APPROVAL_DOC, value: { approve: "x", code: "000 000" }, version: 0 }),
  );
  client.socket.close();
}

beforeAll(async () => {
  session = createHcSession("doriface-loopback-owner");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    log: () => undefined,
  });
});

afterAll(async () => {
  await host.stop();
  await session.dispose();
});

describe("only the loopback owner token reaches the offer and approval documents", () => {
  test("no token: the upgrade is refused and neither document is written", async () => {
    expect((await upgrade(SUBPROTOCOL)).status).toBe(401);
    await expect(openWsClient(host.url, "")).rejects.toThrow("failed");
    expect(await onCore(MESH_OFFER_DOC)).toBeNull();
    expect(await onCore(MESH_APPROVAL_DOC)).toBeNull();
  });

  test("a wrong token: the upgrade is refused and neither document is written", async () => {
    const wrong = generateToken();
    expect((await upgrade(`${SUBPROTOCOL}, doriface.token.${wrong}`)).status).toBe(401);
    await expect(tryWrites(wrong)).rejects.toThrow("failed");
    expect(await onCore(MESH_OFFER_DOC)).toBeNull();
    expect(await onCore(MESH_APPROVAL_DOC)).toBeNull();
  });

  test("the owner's token reaches them: the same write lands", async () => {
    const client = await openWsClient(host.url, token);
    client.socket.send(line(0, "hello", {}));
    await client.reader.line();
    const value = { request: "owner", client: true };
    client.socket.send(line(1, "doc.set", { name: MESH_OFFER_DOC, value, version: 0 }));
    await client.reader.line();
    client.socket.close();
    expect(await onCore(MESH_OFFER_DOC)).toEqual(value);
  });
});
