import { HcConnection } from "@doriface/client";
import { generateX25519, rawStaticKey, type SecureSession, secureLink } from "@doriface/crypto";
import { connectRelayClient } from "@doriface/relay-client";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClockShift, type ClockShift } from "./support/clock-shift.ts";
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

const SLEPT_MS = 5 * 60_000;
/** The wake watch's tick (2 s), its probe (3 s) and the redial: well inside 10 s. */
const RECONNECT_MS = 10_000;

const phone = generateX25519();
const scratch = mkdtempSync(join(tmpdir(), "wake-resume-"));
let relay: MeshRelay | undefined;
let tap: Tap | undefined;
let host: MeshHost | undefined;
let clock: ClockShift | undefined;

setUpOnce(async () => {
  relay = await startMeshRelay();
  tap = makeTap(Number(new URL(relay.url).port), testIp());
  host = await startMeshHost({ name: "wake", relayUrl: tap.url, tap });
  clock = await (await buildClockShift(scratch))(join(scratch, "shift"));
  seedDevices(host, [{ key: phone.publicKey, name: "phone" }]);
  await host.stop();
  await host.start(clock.env);
}, 120_000);

afterAll(async () => {
  await host?.dispose();
  tap?.stop();
  await relay?.stop();
  rmSync(scratch, { recursive: true, force: true });
});

function ready(): {
  readonly relay: MeshRelay;
  readonly tap: Tap;
  readonly host: MeshHost;
  readonly clock: ClockShift;
} {
  if (relay === undefined || tap === undefined || host === undefined || clock === undefined)
    throw new Error("setup failed");
  return { relay, tap, host, clock };
}

async function dial(): Promise<Awaited<ReturnType<typeof connectRelayClient>>> {
  const { relay: front, host: target } = ready();
  return connectRelayClient({ relayUrl: front.url, hostId: target.hostId, createSocket: socketFrom(testIp()) });
}

test("a phone's session open across a host suspend resumes on the host's new uplink, with no new session (#3485)", async () => {
  const { tap: path, host: target, clock: wall } = ready();
  const secure: SecureSession = await secureLink(await dial(), {
    role: "initiator",
    hostId: target.hostId,
    staticKey: rawStaticKey(phone),
    remoteStatic: identityOf(target).noise.publicKey,
  });
  secure.allowResume();
  const connection = await HcConnection.open(secure);
  await connection.call("machine.list");

  const dropped = target.nextLog(
    /relay: uplink closed \(4408: no answer from the relay within 3 s of waking\)/,
    "the wake drop",
    RECONNECT_MS,
  );
  const back = target.nextLog(/relay: connected/, "the host's new uplink", RECONNECT_MS);
  const detached = target.nextLog(/session detached/, "the host keeping the session", RECONNECT_MS);
  const clientDetached = new Promise<void>((resolve) => secure.onDetached(() => resolve()));
  path.stall();
  await wall.shift(SLEPT_MS);
  await Promise.all([dropped, back, detached, clientDetached]);

  const resumed = target.nextLog(/session resumed on a new link/, "the resume", RECONNECT_MS);
  await secure.resume(await dial());
  await resumed;
  await connection.call("machine.list");
  expect(target.logs.filter((line) => line.includes("session resumed on a new link"))).toHaveLength(1);
  connection.close();
}, 60_000);
