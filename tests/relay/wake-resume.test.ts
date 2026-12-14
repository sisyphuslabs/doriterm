import { HcConnection } from "@doriface/client";
import { generateX25519, rawStaticKey, type SecureSession, secureLink } from "@doriface/crypto";
import { connectRelayClient, type WebSocketLink } from "@doriface/relay-client";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClockShift } from "./support/clock-shift.ts";
import { seedDevices } from "./support/mesh/devices.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type MeshHost, startMeshHost } from "./support/mesh/mesh-host.ts";
import { type MeshRelay, startMeshRelay } from "./support/mesh/relay-front.ts";
import { makeTap, type Tap } from "./support/mesh/tap.ts";
import { socketFrom, testIp } from "./support/probe.ts";
import { setUpOnce } from "./support/set-up-once.ts";

// #3485: a host that wakes from a suspend redials its relay uplink within seconds, and a phone's session that was open
// across it carries on through the existing session resume (contract v1.11): no new session, no new attach, so the
// page has nothing to redraw. The suspend is the one a real Linux suspend shows the host process: its wall clock
// jumps while its monotonic clock did not move (support/clock-shift.c), and its old path is dead (the tap stalls it).
// The setup opens the session and puts the host through the suspend; each wait in it is bounded by RECONNECT_MS.

const SLEPT_MS = 5 * 60_000;
/** The wake watch's tick (2 s), its probe (3 s) and the redial: well inside 10 s. */
const RECONNECT_MS = 10_000;
const WAKE_DROP = /relay: uplink closed \(4408: no answer from the relay within 3 s of waking\)/;

const phone = generateX25519();
const scratch = mkdtempSync(join(tmpdir(), "wake-resume-"));
let relay: MeshRelay | undefined;
let tap: Tap | undefined;
let host: MeshHost | undefined;
let phoneSession: { readonly secure: SecureSession; readonly connection: HcConnection } | undefined;
let backMs: number | undefined;

async function dial(front: MeshRelay, target: MeshHost): Promise<WebSocketLink> {
  return connectRelayClient({ relayUrl: front.url, hostId: target.hostId, createSocket: socketFrom(testIp()) });
}

/** The wall-clock shim (support/clock-shift.c) is an LD_PRELOAD library, which only Linux's loader honours. */
const SHIMMABLE = process.platform === "linux";

setUpOnce(async () => {
  if (!SHIMMABLE) return;
  const front = await startMeshRelay();
  relay = front;
  const path = makeTap(Number(new URL(front.url).port), testIp());
  tap = path;
  const target = await startMeshHost({ name: "wake", relayUrl: path.url, tap: path });
  host = target;
  const wall = await (await buildClockShift(scratch))(join(scratch, "shift"));
  seedDevices(target, [{ key: phone.publicKey, name: "phone" }]);
  await target.stop();
  await target.start(wall.env);

  const secure = await secureLink(await dial(front, target), {
    role: "initiator",
    hostId: target.hostId,
    staticKey: rawStaticKey(phone),
    remoteStatic: identityOf(target).noise.publicKey,
  });
  secure.allowResume();
  const connection = await HcConnection.open(secure);
  await connection.call("machine.list");
  phoneSession = { secure, connection };

  const dropped = target.nextLog(WAKE_DROP, "the wake drop", RECONNECT_MS);
  const back = target.nextLog(/relay: connected/, "the host's new uplink", RECONNECT_MS);
  const kept = target.nextLog(/session detached/, "the host keeping the session", RECONNECT_MS);
  const phoneDetached = new Promise<void>((resolve) => secure.onDetached(() => resolve()));
  const woke = performance.now();
  path.stall();
  await wall.shift(SLEPT_MS);
  await Promise.all([dropped, kept, phoneDetached]);
  await back;
  backMs = performance.now() - woke;
}, 120_000);

afterAll(async () => {
  phoneSession?.connection.close();
  await host?.dispose();
  tap?.stop();
  await relay?.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test.skipIf(!SHIMMABLE)("a host that wakes from a suspend is on the relay again within 10 s (#3485)", () => {
  expect(backMs).toBeLessThan(RECONNECT_MS);
  expect(host?.logs.filter((line) => WAKE_DROP.test(line))).toHaveLength(1);
});

test.skipIf(!SHIMMABLE)(
  "a phone's session open across the suspend resumes on the host's new uplink, with no new session (#3485)",
  async () => {
    if (relay === undefined || host === undefined || phoneSession === undefined) throw new Error("setup failed");
    const { secure, connection } = phoneSession;
    const resumed = host.nextLog(/session resumed on a new link/, "the resume", RECONNECT_MS);
    await secure.resume(await dial(relay, host));
    await resumed;
    await connection.call("machine.list");
    expect(host.logs.filter((line) => line.includes("session resumed on a new link"))).toHaveLength(1);
  },
);
