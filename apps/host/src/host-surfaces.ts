import { base64urlDecode, DEFAULT_RELAY_URL, fingerprintOf } from "@doriface/crypto";
import type { MeshStatus } from "@doriface/protocol";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { auditCallerOf } from "./audit/audit-caller.ts";
import { copyAuditLogOnce } from "./audit/audit-copy.ts";
import { AuditLog } from "./audit/audit-log.ts";
import { mcpAudit } from "./audit/mcp-audit.ts";
import { DeviceSurface } from "./device-surface.ts";
import { meshPeer } from "./e2ee/authorize.ts";
import type { e2eeDeps } from "./host-e2ee.ts";
import { HOST_VERSION, type HostOptions } from "./host-types.ts";
import { hcCli } from "./mcp/hc-cli.ts";
import { meshToolDeps } from "./mcp/mesh-deps.ts";
import { coreStateDirOf } from "./mcp/private-paths.ts";
import { serveMcpLines } from "./mcp/serve.ts";
import { McpSurface } from "./mcp-surface.ts";
import { openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";
import { PairOffers } from "./pair-surface.ts";
import type { HostPush } from "./push/host-push.ts";
import type { PushLink } from "./push/push-stream.ts";
import type { SkillFile } from "./skill/bundle-macro.ts";
import { DEFAULT_SCOPES, type Scope, SCOPES } from "./state/scopes.ts";
import type { HostTelemetrySurface } from "./telemetry/host-telemetry.ts";
import { NO_USAGE } from "./telemetry/usage-counts.ts";

export interface SurfaceParts {
  readonly options: HostOptions;
  readonly e2ee: ReturnType<typeof e2eeDeps> | undefined;
  readonly push: HostPush | undefined;
  readonly meshStatus: (() => MeshStatus | undefined) | undefined;
  readonly refreshMeshLines: () => Promise<void>;
  /** The Doriterm skill MCP sessions get as their manual. */
  readonly skill: readonly SkillFile[];
  /** Starts the host's writers on its core once it is in a mesh, as the control socket's `mesh-join` does. */
  readonly meshJoined: () => void;
  /** Host telemetry settings and forget facade, when `stateDir` is configured. */
  readonly telemetry?: HostTelemetrySurface | undefined;
}

/** What the gateway serves the app that runs the host and MCP clients: devices, the MCP stream and switch, pairing. */
export function ownerSurfaces({
  options,
  e2ee,
  push,
  meshStatus,
  refreshMeshLines,
  skill,
  meshJoined,
  telemetry,
}: SurfaceParts) {
  // A revoke from the app or an MCP client is the same act as `devices revoke` on the control socket: the file loses
  // the device, the sessions of its key close, and its push subscription goes.
  const deviceSurface =
    e2ee === undefined
      ? undefined
      : new DeviceSurface({
          devices: e2ee.devices,
          changed: async () => {
            e2ee.hostMesh.sweepRoster();
            await e2ee.sessions.closeRevoked();
            push?.prune();
          },
        });
  // An outside agent's sessions and tool calls count toward the day: how many, never what they ran.
  const usage = e2ee?.events?.usage ?? NO_USAGE;
  if (options.stateDir !== undefined && process.platform === "win32") copyAuditLogOnce(options.stateDir, options.log);
  // One audit log per host: every remote session's calls (the gateway's hc sessions and MCP tool calls) go to it.
  const audit = options.stateDir === undefined ? undefined : new AuditLog(options.stateDir, { log: options.log });
  return {
    audit,
    mcp: (link: PushLink, key: string) => {
      usage.count("agent_tool_sessions");
      const id = fingerprintOf(base64urlDecode(key)).replaceAll(" ", "").slice(0, 8);
      serveMcpLines(link, {
        scopes: () => sessionScopes(e2ee, key),
        refused: (needs) =>
          options.log(`mcp: refused a call from ${id}: ${needs === undefined ? "not offered" : `needs ${needs}`}`),
        hostVersion: HOST_VERSION,
        called: () => usage.count("agent_tool_calls"),
        audit: audit === undefined ? undefined : mcpAudit({ caller: mcpCaller(e2ee, key), via: "mcp", sink: audit }),
        runHc: hcCli({ hc: options.hc, session: options.session, env: options.env }),
        skill,
        plan: {
          stateDirs: [
            ...(options.stateDir === undefined ? [] : [resolve(options.stateDir)]),
            join(homedir(), ".local", "state", "doriface-host"),
          ],
          coreStateDir: coreStateDirOf(process.platform, options.env ?? process.env, homedir()),
          home: homedir(),
          cwd: process.cwd(),
        },
        mesh:
          e2ee === undefined || deviceSurface === undefined
            ? undefined
            : meshToolDeps({
                e2ee,
                devices: deviceSurface,
                status: async () => {
                  await refreshMeshLines();
                  return meshStatus?.();
                },
                relayUrl: options.relay?.url ?? DEFAULT_RELAY_URL,
                version: HOST_VERSION,
              }),
        // Each MCP session gets its own connection to this host's core, as an hc session gets its own pipe.
        openHc: async () => {
          const target = {
            hc: options.hc,
            session: options.session,
            env: options.env,
            handshakeTimeoutMs: options.hcHandshakeTimeoutMs,
          };
          const child = spawnHcLink(target);
          try {
            return await openOnCore(child, target);
          } catch (error) {
            child.close();
            throw error;
          }
        },
      });
    },
    pair:
      e2ee === undefined
        ? undefined
        : new PairOffers({
            identity: e2ee.identity,
            pairing: e2ee.pairing,
            devices: e2ee.devices,
            open: (agent, ttlMs) => e2ee.hostMesh.pairDevice({ agent, ttlMs }),
            agentWaiting: () => e2ee.hostMesh.pending.list().some((waiting) => waiting.kind === "agent"),
            deviceWaiting: () => e2ee.hostMesh.pending.list().some((waiting) => waiting.kind === "device"),
            relayUrl: options.relay?.url ?? DEFAULT_RELAY_URL,
          }),
    // The app's own host joins another host's mesh as a machine: `mesh join --yes` with a one-line invite (#3416).
    meshJoin:
      e2ee === undefined
        ? undefined
        : {
            join: async (link: string, name: string | undefined, show?: (digits: string) => void) => {
              const request = { target: link, fingerprint: undefined, name, relay: undefined, yes: true };
              const joined = await e2ee.hostMesh.join({ ...request, ask: show !== undefined }, async (digits) => {
                show?.(digits);
                return true;
              });
              meshJoined();
              return joined;
            },
          },
    // Disconnect in the app (#3439): the same signed revoke `mesh revoke` and MCP's mesh_revoke write.
    meshRevoke:
      e2ee === undefined
        ? undefined
        : {
            preview: (member: string) =>
              e2ee.meshCommands.revoke({ member, compromised: false, yes: false, preview: true }),
            revoke: (member: string, expect: readonly string[]) =>
              e2ee.meshCommands.revoke({ member, compromised: false, yes: true, expect }),
          },
    devices: deviceSurface,
    mcpSurface:
      e2ee === undefined
        ? undefined
        : new McpSurface({
            mcp: e2ee.mcp,
            devices: e2ee.devices,
            sessions: () => e2ee.sessions.mcpSessions(),
            changed: async () => {
              await e2ee.sessions.closeRevoked();
            },
            events: e2ee.events,
          }),
    telemetrySurface: telemetry,
  };
}

/** What an MCP session may do now: what its pairing gave it; a mesh client may do all a member may; else the default. */
function sessionScopes(e2ee: SurfaceParts["e2ee"], key: string): readonly Scope[] {
  const paired = e2ee?.devices.scopes(key);
  if (paired !== undefined) return paired;
  return e2ee?.mesh.authorizeIndex()?.client(key) === undefined ? DEFAULT_SCOPES : SCOPES;
}

/** An MCP session's caller: a mesh client by its card, else the paired device its key is; unreadable mesh state reads as a device. */
function mcpCaller(e2ee: SurfaceParts["e2ee"], key: string) {
  const raw = base64urlDecode(key);
  try {
    return auditCallerOf(meshPeer(e2ee?.mesh.authorizeIndex(), key) ?? { kind: "device" }, raw);
  } catch {
    return auditCallerOf({ kind: "device" }, raw);
  }
}
