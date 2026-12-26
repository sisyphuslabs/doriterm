import { base64urlEncode, type HostIdentity, type SecureLink } from "@doriface/crypto";
import type { RelayProofs } from "@doriface/relay-client";
import { policyFromEnv } from "@doriface/policy";
import { classOfSession } from "./e2ee/session-class.ts";
import { LiveSessions } from "./e2ee/sessions.ts";
import type { HostOptions } from "./host-types.ts";
import type { RelayUsage } from "./relay/relay-usage.ts";
import { meshDeps } from "./mesh/host-deps.ts";
import { type PairingSlotRegistrar, PairingSlots } from "./pairing-slots.ts";
import { DeviceStore } from "./state/devices.ts";
import { HybridDevices } from "./state/hybrid-devices.ts";
import { SuiteKeyStore } from "./state/suite-keys.ts";
import { hasMcpPrincipals, McpSwitch } from "./state/mcp-switch.ts";
import { MeshStore } from "./state/mesh.ts";
import { PairingStore } from "./state/pairing.ts";
import type { HostEvents } from "./telemetry/host-events.ts";

export function e2eeDeps(
  stateDir: string,
  identity: HostIdentity,
  registrar: PairingSlotRegistrar | undefined,
  options: HostOptions,
  proofs: RelayProofs | undefined,
  usage?: RelayUsage,
  events?: HostEvents,
) {
  const devices = new DeviceStore(stateDir);
  const suiteKeys = new SuiteKeyStore(stateDir, identity, {
    requireHybrid: options.requirePq,
    rollbackPq: options.rollbackPq,
    log: options.log,
  });
  const hybridDevices = new HybridDevices(stateDir);
  if (suiteKeys.rollbackPq) {
    suiteKeys.available();
    hybridDevices.clear();
  }
  const mcp = new McpSwitch(stateDir);
  const policy = options.policy ?? policyFromEnv(process.env);
  const pairing = new PairingStore(stateDir, options.log);
  const mesh = new MeshStore(stateDir, { log: options.log });
  mesh.ensureIndex();
  mcp.settleUnset(() => hasMcpPrincipals(devices, mesh), options.log);
  /** Filled in once the LAN listener has its port. */
  const lanUrls: string[] = [];
  const slots = new PairingSlots(pairing, identity.noise.publicKey, registrar, options.log);
  // A person's device (paired, or a mesh client) counts toward the day's devices, once however many sessions it opens.
  const connected = (session: SecureLink): void => {
    if (classOfSession(session) === "device") events?.usage.deviceConnected(base64urlEncode(session.remoteStatic));
  };
  const sessions = new LiveSessions(devices, options.log, mesh, mcp, connected);
  const meshParts = meshDeps({
    stateDir,
    identity,
    mesh,
    slots,
    sessions,
    policy,
    hc: {
      hc: options.hc,
      session: options.session,
      env: options.env,
      handshakeTimeoutMs: options.hcHandshakeTimeoutMs,
    },
    relay: {
      url: options.relay?.url,
      createSocket: options.relay?.createSocket,
      proofs,
      traffic: options.relay?.traffic,
      localOnly: options.localOnly,
      usage,
    },
    program: options.meshProgram,
    hooks: options.meshHooks,
    events,
    log: options.log,
  });
  return {
    identity,
    lanUrls,
    devices,
    mcp,
    pairing,
    mesh,
    slots,
    sessions,
    policy,
    live: { count: (replacing?: string) => sessions.count(replacing) },
    /** A state file changed on disk, whoever wrote it: revoked sessions close, and a mesh.json repaired by hand syncs. */
    stateChanged: () => {
      sessions.closeRevoked();
      meshParts.sync.changed();
    },
    ...meshParts,
    approvals: meshParts.hostMesh.pending,
    suite: {
      requireHybrid: suiteKeys.requireHybrid,
      rollbackPq: suiteKeys.rollbackPq,
      devices: hybridDevices,
      hostSuite: () => suiteKeys.available(),
    },
    rekeyInterval: options.rekeyInterval,
    events,
    log: options.log,
  };
}
