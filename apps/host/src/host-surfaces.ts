import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import type { MeshStatus } from "@doriface/protocol";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DeviceSurface } from "./device-surface.ts";
import type { e2eeDeps } from "./host-e2ee.ts";
import { HOST_VERSION, type HostOptions } from "./host-types.ts";
import { hcCli } from "./mcp/hc-cli.ts";
import { meshToolDeps } from "./mcp/mesh-deps.ts";
import { serveMcpLines } from "./mcp/serve.ts";
import { McpSurface } from "./mcp-surface.ts";
import { openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";
import { PairOffers } from "./pair-surface.ts";
import type { HostPush } from "./push/host-push.ts";
import type { PushLink } from "./push/push-stream.ts";
import type { SkillFile } from "./skill/bundle-macro.ts";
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
  return {
    mcp: (link: PushLink) => {
      usage.count("agent_tool_sessions");
      serveMcpLines(link, {
        hostVersion: HOST_VERSION,
        called: () => usage.count("agent_tool_calls"),
        runHc: hcCli({ hc: options.hc, session: options.session, env: options.env }),
        skill,
        plan: {
          stateDirs: [
            ...(options.stateDir === undefined ? [] : [resolve(options.stateDir)]),
            join(homedir(), ".local", "state", "doriface-host"),
          ],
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
            open: (agent) => e2ee.hostMesh.pairDevice(agent),
            agentWaiting: () => e2ee.hostMesh.pending.list().some((waiting) => waiting.kind === "agent"),
            relayUrl: options.relay?.url ?? DEFAULT_RELAY_URL,
          }),
    // The app's own host joins another host's mesh as a machine: `mesh join --yes` with a one-line invite (#3416).
    meshJoin:
      e2ee === undefined
        ? undefined
        : {
            join: async (link: string, name: string | undefined) => {
              const joined = await e2ee.hostMesh.join({
                target: link,
                fingerprint: undefined,
                name,
                relay: undefined,
                yes: true,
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
