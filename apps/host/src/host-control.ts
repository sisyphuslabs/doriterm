import type { MeshStatus } from "@doriface/protocol";
import type { AuditLog } from "./audit/audit-log.ts";
import { listenControl } from "./control.ts";
import { type DeviceSurface, UnknownDeviceError } from "./device-surface.ts";
import type { e2eeDeps } from "./host-e2ee.ts";
import type { McpSurface } from "./mcp-surface.ts";
import type { HostPush } from "./push/host-push.ts";
import type { RelayUsage } from "./relay/relay-usage.ts";
import type { PairOffers } from "./pair-surface.ts";

/** How long the desktop app's `pair-offer` lives (#2805): the app redeems it at once, on a slow computer too. */
export const APP_PAIR_OFFER_TTL_MS = 60 * 1000;
import { intoInviteFile, requiredLink } from "./invite-file.ts";
import { noPassReason, passFor, SHORT_OFFER_TTL_MS } from "./state/first-device.ts";
import { pendingToWire } from "./state/pairing.ts";
import type { HostTelemetrySurface } from "./telemetry/host-telemetry.ts";
import { shownJoin } from "./mesh/pending-joins.ts";

export interface ControlSurfaces {
  readonly pair?: Pick<PairOffers, "open" | "state"> | undefined;
  readonly devices?: Pick<DeviceSurface, "list" | "revoke"> | undefined;
  readonly mcp?: Pick<McpSurface, "state" | "set"> | undefined;
}

/** The control socket is how `devices revoke` closes live sessions, so a host that cannot open it does not start. */
export function openControl(
  stateDir: string,
  e2ee: ReturnType<typeof e2eeDeps>,
  meshStatus: (() => Promise<MeshStatus | undefined>) | undefined,
  push: HostPush | undefined,
  /** Writes the host's facts again after `skill install` or `skill uninstall` changed the skill on this machine. */
  skillChanged?: () => void,
  /** Starts the host's writers on its core once it is in a mesh, whose reconciler brings the core up. */
  meshJoined?: () => void,
  /** Reloads or forgets host telemetry state on demand over `host.sock`. */
  telemetry?: HostTelemetrySurface,
  usage?: Pick<RelayUsage, "status">,
  audit?: Pick<AuditLog, "status">,
  /** Owner surfaces exposed over `host.sock` to the same-user desktop app (#2805, #4668). */
  surfaces?: ControlSurfaces,
) {
  const pair = surfaces?.pair;
  const devices = surfaces?.devices;
  const mcp = surfaces?.mcp;
  return listenControl(
    stateDir,
    async (request, closed, confirm) => {
      switch (request.op) {
        case "audit-status":
          return audit?.status() ?? null;
        case "devices-list":
          if (devices === undefined) throw new Error("this host cannot list paired devices");
          return { devices: devices.list() };
        case "device-revoke": {
          if (devices === undefined) throw new Error("this host cannot revoke paired devices");
          try {
            const revoked = await devices.revoke(request.id);
            return { state: "revoked", revoked, devices: devices.list() };
          } catch (error) {
            if (error instanceof UnknownDeviceError) return { state: "not-found", devices: devices.list() };
            throw error;
          }
        }
        case "devices-changed":
          e2ee.hostMesh.sweepRoster();
          push?.prune();
          return e2ee.sessions.closeRevoked();
        case "mcp-state":
          if (mcp === undefined) throw new Error("this host cannot report MCP state");
          return mcp.state();
        case "mcp-set":
          if (mcp === undefined) throw new Error("this host cannot change MCP state");
          return await mcp.set(request.enabled);
        case "mcp-changed":
          return e2ee.sessions.closeRevoked();
        case "mcp-status":
          return { sessions: e2ee.sessions.mcpSessions() };
        case "mesh-changed":
          e2ee.sync.changed();
          meshJoined?.();
          push?.prune();
          return e2ee.sessions.closeRevoked();
        case "pair": {
          if (request.auto === true) {
            const unasked = passFor("script-device", e2ee.devices, e2ee.mesh);
            if (unasked === undefined) throw new Error(noPassReason(e2ee.devices, e2ee.mesh));
            const link = requiredLink(request.link);
            const offer = { mcp: request.mcp, unasked, ttlMs: SHORT_OFFER_TTL_MS };
            return intoInviteFile(e2ee, await e2ee.hostMesh.pairDevice(offer), link);
          }
          // An assistant's offer is an agent offer: its command shows the digits and waits (#2939).
          const offer = await e2ee.hostMesh.pairDevice({ agent: request.mcp !== undefined, mcp: request.mcp });
          return { ...pendingToWire(offer), asks: true };
        }
        case "pair-next":
          return e2ee.hostMesh.pending.nextAsking(closed);
        case "pair-state":
          return pair === undefined ? { state: "none" } : pair.state();
        case "pair-open": {
          if (pair === undefined) return { state: "none" };
          const answer = await pair.open(request.agent === true);
          const expires = answer.state === "pending" ? new Date(answer.offer.expiresAt).toISOString() : answer.state;
          const kind = request.agent === true ? "agent" : "device";
          e2ee.log(`control: pair-open opened a single-use ${kind} offer (expires ${expires})`);
          return answer;
        }
        // The answer the loopback `POST /v1/pair` gives the app that runs the host: a pending offer with its link, so the
        // desktop app on a machine whose host runs as a service pairs with it as a device (#2805, ruling C). It never
        // receives the host's client token; the pairing makes it a listed, revocable device.
        case "pair-offer": {
          if (pair === undefined) return { state: "none" };
          // Short-lived (LEAD read on #4078): the desktop app redeems it at once, and the offer is single-use as every
          // device offer is. It asks as a terminal's does, and the app answers for itself: it sends the digits of its own
          // handshake back over this socket (mesh-pending, mesh-approve), which binds the approval to that very device.
          // Each one is logged without its link or code.
          const answer = await pair.open(false, APP_PAIR_OFFER_TTL_MS);
          const expires = answer.state === "pending" ? new Date(answer.offer.expiresAt).toISOString() : answer.state;
          e2ee.log(`control: pair-offer opened a single-use device offer for the desktop app (expires ${expires})`);
          return answer;
        }
        case "mesh-pair": {
          const link = request.auto ? requiredLink(request.link) : undefined;
          const pass = request.auto ? passFor("script-machine", e2ee.devices, e2ee.mesh) : undefined;
          const offer = await e2ee.hostMesh.pair(pass, request.ttlMs, request.scope);
          return link === undefined ? pendingToWire(offer) : intoInviteFile(e2ee, offer, link);
        }
        case "mesh-pending":
          if (request.invite !== undefined) {
            const own = e2ee.hostMesh.pending.list().find(({ invite }) => invite === request.invite);
            return own === undefined ? null : shownJoin(own);
          }
          return shownJoin(await e2ee.hostMesh.pending.next(closed));
        case "mesh-approve": {
          const { name, invite } = e2ee.hostMesh.pending.list().find(({ nonce }) => nonce === request.nonce) ?? {};
          if (request.invite !== undefined && request.invite !== invite) {
            e2ee.log(`control: refused an answer about another invite than "${name ?? ""}" came on, over host.sock`);
            return { decided: false };
          }
          const decided = e2ee.hostMesh.pending.decide(request.nonce, request.approve, request.code);
          if (decided) e2ee.log(`control: ${request.approve ? "approved" : "refused"} "${name ?? ""}" over host.sock`);
          return { decided };
        }
        case "mesh-join": {
          const joined = await e2ee.hostMesh.join(request, confirm);
          meshJoined?.();
          return joined;
        }
        case "relay-usage":
          return usage?.status(e2ee) ?? null;
        case "mesh-status": {
          const unreadable = e2ee.mesh.unreadable();
          return (await meshStatus?.()) ?? (unreadable === undefined ? null : { unreadable });
        }
        case "mesh-revoke":
          return e2ee.meshCommands.revoke(request);
        case "mesh-rename":
          return e2ee.meshCommands.rename(request);
        case "skill-changed":
          skillChanged?.();
          return { refreshed: skillChanged !== undefined };
        case "telemetry-changed":
          return telemetry === undefined ? { updated: false } : telemetry.reload();
        case "telemetry-forget":
          return telemetry === undefined
            ? {
                kind: "forgotten",
                hadInstallId: false,
                purgedQueueCount: 0,
                remoteScheduled: false,
                localAction: "none",
              }
            : telemetry.forget({
                rotate: request.rotate,
                localOnly: request.localOnly,
                endpoint: request.endpoint,
              });
        case "mesh-leave":
          return request.preview === true ? e2ee.meshCommands.leavePreview() : e2ee.meshCommands.leave(request.expect);
      }
    },
    { log: e2ee.log },
  );
}

/**
 * The control socket of a host that keeps state, or none for a host without one. Its mesh status is read after the
 * mesh lines are refreshed, as the published one is (#754); a socket that cannot open stops the start.
 */
export function openHostControl(
  stateDir: string | undefined,
  e2ee: ReturnType<typeof e2eeDeps> | undefined,
  meshStatus: (() => MeshStatus | undefined) | undefined,
  refreshMeshLines: () => Promise<void>,
  push: HostPush | undefined,
  writers: { readonly skillChanged?: (() => void) | undefined; readonly startIfInMesh: () => void },
  telemetry?: HostTelemetrySurface,
  usage?: Pick<RelayUsage, "status">,
  audit?: Pick<AuditLog, "status">,
  surfaces?: ControlSurfaces,
): ReturnType<typeof openControl> | undefined {
  if (stateDir === undefined || e2ee === undefined) return undefined;
  const status =
    meshStatus === undefined
      ? undefined
      : async () => {
          await refreshMeshLines();
          return meshStatus();
        };
  try {
    return openControl(
      stateDir,
      e2ee,
      status,
      push,
      writers.skillChanged,
      writers.startIfInMesh,
      telemetry,
      usage,
      audit,
      surfaces,
    );
  } catch (error) {
    throw new Error(`cannot open the control socket that devices revoke uses: ${String(error)}`, { cause: error });
  }
}
