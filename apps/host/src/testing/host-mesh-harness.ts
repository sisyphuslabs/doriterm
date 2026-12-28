import { rawStaticKey, secureLink, type SecureLink, SessionKind } from "@doriface/crypto";
import { memoryLinkPair, type MemoryEnd } from "@doriface/crypto/testing";
import { meshInviteOf } from "@doriface/mesh/join";
import { OPEN_POLICY } from "@doriface/policy";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptE2ee } from "../e2ee/accept.ts";
import { LiveSessions } from "../e2ee/sessions.ts";
import { HostMesh } from "../mesh/host-mesh.ts";
import { runJoiner } from "../mesh/join.ts";
import { JOINER_EXPECTS, MeshLines } from "../mesh/lines.ts";
import { PairingSlots } from "../pairing-slots.ts";
import { DeviceStore } from "../state/devices.ts";
import { MeshStore } from "../state/mesh.ts";
import { PairingStore } from "../state/pairing.ts";
import type { HostEvents } from "../telemetry/host-events.ts";
import type { Side } from "./join-harness.ts";
import { machine } from "./mesh-history.ts";
import { passOf } from "./passes.ts";

const dirs: string[] = [];
const stops: (() => void)[] = [];

/** Stops the offers and removes the state dirs of every host `hostMesh` made. */
export function removeHostMeshes(): void {
  for (const stop of stops.splice(0)) stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export const log = (): void => {};
export const invite = meshInviteOf({ kind: "link", mesh: true });
export const comparison = { handshakeHash: new Uint8Array(32), yes: true, confirm: undefined };

/** A running host's mesh, "alpha", on a fresh state dir; `create` makes its HostMesh, recording to `events` if given. */
export function hostMesh(sync?: (session: SecureLink) => void, Sessions = LiveSessions) {
  const dir = mkdtempSync(join(tmpdir(), "dh-host-mesh-"));
  dirs.push(dir);
  const m = machine("alpha");
  const mesh = new MeshStore(dir, { log });
  const slots = new PairingSlots(new PairingStore(dir, log), m.identity.noise.publicKey, undefined, log);
  stops.push(() => slots.stop());
  const sessions = new Sessions(new DeviceStore(dir), log, mesh);
  const create = (events?: HostEvents): HostMesh =>
    new HostMesh({
      stateDir: dir,
      identity: m.identity,
      mesh,
      slots,
      sessions,
      policy: OPEN_POLICY,
      // No core of this computer: a test that founds its mesh here names the core itself (`mesh.found`), or fails.
      hc: { hc: "hc-that-is-never-run" },
      relay: { url: undefined },
      log,
      sync,
      floor: () => undefined,
      events,
    });
  return { dir, m, mesh, sessions, create };
}

export type HostMeshFixture = ReturnType<typeof hostMesh>;

export const pairLink = (
  end: MemoryEnd,
  remoteStatic: Uint8Array,
  kind: SessionKind = SessionKind.PairLink,
): SecureLink =>
  Object.assign(end, {
    kind,
    remoteStatic,
    handshakeHash: new Uint8Array(32),
    peerName: "beta",
    lanUrls: [],
    stream: "mesh" as const,
  });

/** `joiner` pairs on a fresh `--auto` mesh offer of `host`, which then serves the join. */
export async function joining(fixture: HostMeshFixture, host: HostMesh, joiner: Side) {
  const offer = await host.pair(passOf("script-machine"));
  const [inviterEnd, joinerEnd] = memoryLinkPair();
  const [served, joined] = await Promise.all([
    acceptE2ee(
      inviterEnd,
      {
        identity: fixture.m.identity,
        mesh: fixture.mesh,
        pairing: new PairingStore(fixture.dir),
        devices: new DeviceStore(fixture.dir),
        policy: OPEN_POLICY,
        live: fixture.sessions,
        lanUrls: [],
        log,
      },
      { kind: "relay" },
    ),
    secureLink(joinerEnd, {
      role: "initiator",
      hostId: fixture.m.identity.hostId,
      staticKey: rawStaticKey(joiner.m.identity.noise),
      remoteStatic: fixture.m.identity.noise.publicKey,
      stream: "mesh",
      pairing: { mode: "link", linkSecret: offer.linkSecret, name: joiner.m.name },
    }),
  ]);
  if (served === undefined) throw new Error("the join handshake was refused");
  host.serve(served);
  return { inviterEnd, joined, served };
}

/** The joiner's side of a join `joining` opened, run to its end. */
export async function finishJoining(fixture: HostMeshFixture, joiner: Side, joined: SecureLink): Promise<void> {
  const dialed = { hostId: fixture.m.identity.hostId, noisePub: fixture.m.identity.noise.publicKey };
  const ctx = {
    ...comparison,
    invite,
    identity: joiner.m.identity,
    mesh: joiner.mesh,
    own: { name: joiner.m.name, hcId: `core-${joiner.m.name}` },
    dialed,
    log,
  };
  await runJoiner(new MeshLines(joined, JOINER_EXPECTS), { ...ctx, deadline: Date.now() + 60_000 });
}
