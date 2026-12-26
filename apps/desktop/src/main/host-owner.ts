import { MESH_FILE } from "@doriface/host/state-dir";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  isMcpClient,
  isPairedDevice,
  type LocalHostEndpoint,
  type McpAnswer,
  type McpRequest,
  type PairedDevice,
  type PairedDevicesAnswer,
  type PairOfferAnswer,
  type PairOfferRequest,
  type RevokeDeviceAnswer,
} from "../shared/bridge.ts";
import type { MeshJoinAnswer } from "../shared/mesh-join.ts";
import { isMeshRevokeAnswer, type MeshRevokeAnswer } from "../shared/mesh-revoke.ts";
import { requestPairedDevices, revokePairedDevice } from "./devices.ts";
import { LocalHostStartError } from "./local-host.ts";
import { requestMcp } from "./mcp.ts";
import { requestMeshJoin } from "./mesh-join.ts";
import { requestMeshRevoke } from "./mesh-revoke.ts";
import { pairOfferAnswer, requestPairOffer } from "./pair-offer.ts";
import { requestRunningHost, type RunningHostReply } from "./running-host.ts";

const MESH_JOIN_TIMEOUT_MS = 120_000;
const MESH_REVOKE_TIMEOUT_MS = 30_000;

export interface HostOwnerTarget {
  runningEndpoint(): LocalHostEndpoint | undefined;
  stateDir(): string | undefined;
  startWithoutOffer(): Promise<LocalHostEndpoint>;
}

export interface HostOwner {
  pairOffer(request: PairOfferRequest): Promise<PairOfferAnswer>;
  pairedDevices(): Promise<PairedDevicesAnswer>;
  revokeDevice(id: string): Promise<RevokeDeviceAnswer>;
  mcp(request: McpRequest): Promise<McpAnswer>;
  meshJoin(link: string, name: string | undefined): Promise<MeshJoinAnswer>;
  meshRevoke(member: string, expect: readonly string[] | undefined): Promise<MeshRevokeAnswer>;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const unavailable = (reason: string): { readonly state: "unavailable"; readonly reason: string } => ({
  state: "unavailable",
  reason,
});
const meshFailed = (reason: string): { readonly refused: "failed"; readonly reason: string } => ({
  refused: "failed",
  reason,
});

function devicesOf(value: unknown, key: string): readonly PairedDevice[] | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const devices: unknown = Reflect.get(value, key);
  return Array.isArray(devices) && devices.every(isPairedDevice) ? devices : undefined;
}

function parseDevicesList(result: unknown): PairedDevicesAnswer {
  const devices = devicesOf(result, "devices");
  return devices === undefined
    ? unavailable("This computer's host sent a device list this app does not understand.")
    : { state: "listed", devices };
}

function parseDeviceRevoke(result: unknown): RevokeDeviceAnswer {
  if (typeof result !== "object" || result === null) {
    return unavailable("This computer's host sent a revoke answer this app does not understand.");
  }
  const state: unknown = Reflect.get(result, "state");
  const devices = devicesOf(result, "devices");
  if (devices === undefined) {
    return unavailable("This computer's host sent a revoke answer this app does not understand.");
  }
  if (state === "not-found") return { state: "not-found", devices };
  if (state === "revoked") {
    const revoked = devicesOf(result, "revoked");
    const [device] = revoked ?? [];
    if (device !== undefined) return { state: "revoked", device, devices };
  }
  return unavailable("This computer's host sent a revoke answer this app does not understand.");
}

function parseMcpState(result: unknown): McpAnswer {
  if (typeof result !== "object" || result === null) {
    return unavailable("This computer's host sent an MCP answer this app does not understand.");
  }
  const enabled: unknown = Reflect.get(result, "enabled");
  const clients: unknown = Reflect.get(result, "clients");
  if (typeof enabled !== "boolean" || !Array.isArray(clients) || !clients.every(isMcpClient)) {
    return unavailable("This computer's host sent an MCP answer this app does not understand.");
  }
  return { state: "read", enabled, clients: clients.map(({ id, name }) => ({ id, name })) };
}

function parseMeshJoin(result: unknown): MeshJoinAnswer {
  if (typeof result === "object" && result !== null) {
    const meshId: unknown = Reflect.get(result, "meshId");
    const hostId: unknown = Reflect.get(result, "hostId");
    if (typeof meshId === "string" && typeof hostId === "string") return { joined: { meshId, hostId } };
  }
  return meshFailed("This computer's host sent a join answer this app does not understand.");
}

/** The host's words for a hostId its mesh does not hold (apps/host/src/mesh/revoke-plan.ts). */
const NO_SUCH_MEMBER = /^no member ".*" in this host's view of the mesh/;

/**
 * The page names the machine by its hostId, so the host's answers tell apart a computer that is in no mesh from one that
 * is in a mesh but does not know that machine, which may already be disconnected or be in another mesh (#5259).
 */
const classifyRevoke = (answer: MeshRevokeAnswer): MeshRevokeAnswer => {
  if (!("refused" in answer) || answer.refused !== "failed") return answer;
  if (answer.reason === "this host is in no mesh") return { refused: "not-member" };
  if (NO_SUCH_MEMBER.test(answer.reason)) return { refused: "unknown-member" };
  return answer;
};

function parseMeshRevoke(result: unknown): MeshRevokeAnswer {
  if (result === null) return { refused: "not-member" };
  if (typeof result === "object" && result !== null) {
    const answer = {
      written: Reflect.get(result, "written"),
      subjects: Reflect.get(result, "subjects"),
      clients: Reflect.get(result, "clients") ?? [],
    };
    if (isMeshRevokeAnswer(answer)) return answer;
  }
  return meshFailed("This computer's host sent a revoke answer this app does not understand.");
}

function mapControlReply<T>(
  reply: Exclude<RunningHostReply, { readonly kind: "no-host" }>,
  parseOk: (result: unknown) => T,
  onUnavailable: (reason: string) => T,
  tooOldMessage: string,
): T {
  switch (reply.kind) {
    case "ok":
      return parseOk(reply.result);
    case "error":
      return onUnavailable(reply.message === "unknown control request" ? tooOldMessage : reply.message);
    case "unavailable":
      return onUnavailable(reply.reason);
  }
}

async function runOwnerOp<T>(
  target: HostOwnerTarget,
  op: {
    readonly control: Readonly<Record<string, unknown>>;
    readonly timeoutMs?: number;
    readonly viaEndpoint: (endpoint: LocalHostEndpoint) => Promise<T>;
    readonly parseControl: (result: unknown) => T;
    readonly onUnavailable: (reason: string) => T;
    readonly tooOldMessage: string;
    /** The answer without a host, where starting one could only refuse; undefined starts it. */
    readonly withoutHost?: (stateDir: string) => T | undefined;
    readonly onStartFailed?: (details: string) => T;
  },
): Promise<T> {
  const running = target.runningEndpoint();
  if (running !== undefined) return op.viaEndpoint(running);

  const dir = target.stateDir();
  if (dir !== undefined) {
    const reply = await requestRunningHost(dir, op.control, op.timeoutMs);
    if (reply.kind !== "no-host") {
      return mapControlReply(reply, op.parseControl, op.onUnavailable, op.tooOldMessage);
    }
    const answer = op.withoutHost?.(dir);
    if (answer !== undefined) return answer;
  }

  let endpoint: LocalHostEndpoint;
  try {
    endpoint = await target.startWithoutOffer();
  } catch (error) {
    if (error instanceof LocalHostStartError && error.failure.code === "already-running" && dir !== undefined) {
      const retry = await requestRunningHost(dir, op.control, op.timeoutMs);
      if (retry.kind !== "no-host") {
        return mapControlReply(retry, op.parseControl, op.onUnavailable, op.tooOldMessage);
      }
      return op.onUnavailable(error.failure.message);
    }
    return (op.onStartFailed ?? op.onUnavailable)(errorMessage(error));
  }
  return op.viaEndpoint(endpoint);
}

/**
 * Routes owner-surface desktop operations to the bundled host when it is already up, to an already-running
 * `doriface-host` service over its peer-uid-guarded `host.sock`, or to a freshly started bundled host without ever
 * leaking a single-use `pair-offer` or exposing the service's client token (#4668).
 */
export function createHostOwner(target: HostOwnerTarget): HostOwner {
  return {
    pairOffer: async (request) => {
      const tooOldMessage =
        "This computer's doriface-host service is too old to offer this computer; update and restart it.";
      const answer = await runOwnerOp<PairOfferAnswer>(target, {
        control: request === "state" ? { op: "pair-state" } : { op: "pair-open", agent: request === "open-agent" },
        viaEndpoint: (endpoint) => requestPairOffer(endpoint, request),
        parseControl: (result) =>
          pairOfferAnswer(result) ?? unavailable("This computer's host sent an answer this app does not understand."),
        onUnavailable: unavailable,
        tooOldMessage,
      });
      // An assistant pairs for MCP only: an older host's offer, which does not say so, is not shown.
      const ordinary = request === "open-agent" && answer.state === "pending" && answer.offer.mcp === undefined;
      return ordinary ? unavailable(tooOldMessage) : answer;
    },
    pairedDevices: () =>
      runOwnerOp(target, {
        control: { op: "devices-list" },
        viaEndpoint: (endpoint) => requestPairedDevices(endpoint),
        parseControl: parseDevicesList,
        onUnavailable: unavailable,
        tooOldMessage:
          "This computer's doriface-host service is too old to list its paired devices; update and restart it.",
      }),
    revokeDevice: (id) =>
      runOwnerOp(target, {
        control: { op: "device-revoke", id },
        viaEndpoint: (endpoint) => revokePairedDevice(endpoint, id),
        parseControl: parseDeviceRevoke,
        onUnavailable: unavailable,
        tooOldMessage:
          "This computer's doriface-host service is too old to revoke paired devices; update and restart it.",
      }),
    mcp: (request) =>
      runOwnerOp(target, {
        control: request === "state" ? { op: "mcp-state" } : { op: "mcp-set", enabled: request === "on" },
        viaEndpoint: (endpoint) => requestMcp(endpoint, request),
        parseControl: parseMcpState,
        onUnavailable: unavailable,
        tooOldMessage: "This computer's doriface-host service is too old to manage MCP clients; update and restart it.",
      }),
    meshJoin: (link, name) =>
      runOwnerOp(target, {
        control: {
          op: "mesh-join",
          target: link,
          fingerprint: undefined,
          name,
          relay: undefined,
          yes: true,
        },
        timeoutMs: MESH_JOIN_TIMEOUT_MS,
        viaEndpoint: (endpoint) => requestMeshJoin(endpoint, link, name),
        parseControl: parseMeshJoin,
        onUnavailable: meshFailed,
        tooOldMessage: "This computer's doriface-host service is too old to join a mesh; update and restart it.",
      }),
    meshRevoke: async (member, expect) =>
      classifyRevoke(
        await runOwnerOp<MeshRevokeAnswer>(target, {
          control: {
            op: "mesh-revoke",
            member,
            compromised: false,
            yes: expect !== undefined,
            preview: expect === undefined,
            ...(expect === undefined ? {} : { expect }),
          },
          timeoutMs: MESH_REVOKE_TIMEOUT_MS,
          viaEndpoint: (endpoint) => requestMeshRevoke(endpoint, member, expect),
          parseControl: parseMeshRevoke,
          onUnavailable: meshFailed,
          tooOldMessage:
            "This computer's doriface-host service is too old to disconnect a machine; update and restart it.",
          // Only a member signs a revoke: a host that never joined a mesh is not started, nor asked to install what it runs.
          withoutHost: (dir) => (existsSync(join(dir, MESH_FILE)) ? undefined : { refused: "not-member" }),
          onStartFailed: (details) => ({ refused: "failed", reason: "This computer's host did not start.", details }),
        }),
      ),
  };
}
