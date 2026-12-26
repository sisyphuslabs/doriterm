import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildPairingDeepLink } from "@doriface/crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { inMeshAlready, meshLeaveCommand } from "./mesh/join-dial.ts";
import { machineInviteOf } from "./owner-routes.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { MeshStore } from "./state/mesh.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";

// #3416: the desktop app joins its own host to another host's mesh with a machine invite, over the loopback gateway.
const token = generateToken();
let session: HcSession;
let host: Host;
let stateDir: string;

/** An invite naming this host itself: a real link the route takes, which the join then refuses before any network. */
const ownInvite = (mesh: boolean): string => {
  const identity = loadHostIdentity(stateDir);
  return buildPairingDeepLink({
    hostId: identity.hostId,
    noiseStaticPub: identity.noise.publicKey,
    signPub: identity.sign.publicKey,
    linkSecret: new Uint8Array(32).fill(7),
    relayUrl: "wss://relay.invalid",
    mesh,
  });
};

const post = (body: unknown, auth: string | null = `Bearer ${token}`): Promise<Response> =>
  fetch(`http://127.0.0.1:${host.port}/v1/mesh/join`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth === null ? {} : { authorization: auth }) },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-mesh-join-route-"));
  session = createHcSession("doriface-mesh-join-route-test");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    log: () => {},
  });
});

afterEach(async () => {
  await host.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

describe("this computer's host joining a mesh on the loopback gateway", () => {
  test("a request without the host's token is refused before the body is read", async () => {
    expect((await post({ link: ownInvite(true) }, null)).status).toBe(401);
    expect((await post({ link: ownInvite(true) }, "Bearer wrong-token-wrong-token-xxx")).status).toBe(401);
  });

  test("a device invite or no link is refused: only a machine invite joins this host", async () => {
    const device = await post({ link: ownInvite(false) });
    expect(device.status).toBe(400);
    expect(await device.json()).toEqual({ error: "this invite adds a device, not a machine" });
    expect((await post({})).status).toBe(400);
    expect((await post({ link: ownInvite(true), name: 7 })).status).toBe(400);
  });

  test("the host's own refusal comes back as a 409 with its reason", async () => {
    const refused = await post({ link: ownInvite(true) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "this invite is this host's own: run mesh join on the machine that joins",
    });
  });

  test("a host in a mesh already refuses with its leave command beside the error", async () => {
    const identity = loadHostIdentity(stateDir);
    const store = new MeshStore(stateDir, { log: () => {} });
    expect(store.found(identity, { name: "here", hcId: "core-here" })).toBe(true);
    const expected = inMeshAlready(store.read()?.meshId ?? "", store.authorizeIndex(), stateDir);
    const refused = await post({ link: ownInvite(true) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: expected.message, leave: meshLeaveCommand(stateDir) });
  });
});

describe("machineInviteOf", () => {
  test("takes a mesh link and an optional name, and nothing else", () => {
    expect(machineInviteOf(null)).toEqual({ error: "link must be a mesh invite link" });
    expect(machineInviteOf({ link: "x".repeat(4096) })).toEqual({ error: "link must be a mesh invite link" });
    expect("error" in machineInviteOf({ link: "not a link" })).toBe(true);
  });
});
