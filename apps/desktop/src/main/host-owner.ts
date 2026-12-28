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
import type { HostCommand } from "./host-command.ts";
import { LocalHostStartError } from "./local-host.ts";
import { requestMcp } from "./mcp.ts";
import { requestMeshJoin } from "./mesh-join.ts";
import { requestMeshRevoke } from "./mesh-revoke.ts";
import { pairOfferAnswer, requestPairOffer } from "./pair-offer.ts";
import { requestRunningHost, type RunningHostReply } from "./running-host.ts";

const MESH_JOIN_TIMEOUT_MS = 120_000;
const MESH_REVOKE_TIMEOUT_MS = 30_000;

export interface HostOwnerTarget {
  /** The bundled host's program, which asks a running host on Windows. */
  readonly command: HostCommand;
  runningEndpoint(): LocalHostEndpoint | undefined;
  stateDir(): string | undefined;
  startWithoutOffer(): Promise<LocalHostEndpoint>;
}

export interface HostOwner {
  pairOffer(request: PairOfferRequest): Promise<PairOfferAnswer>;
  pairedDevices(): Promise<PairedDevicesAnswer>;
  revokeDevice(id: string): Promise<RevokeDeviceAnswer>;
  mcp(request: McpRequest): Promise<McpAnswer>;
  /** `show` hears the six digits the person types on the inviting computer, when it asks for them. */
  meshJoin(link: string, name: string | undefined, show?: (digits: string) => void): Promise<MeshJoinAnswer>;
  meshRevoke(member: string, expect: readonly string[] | undefined): Promise<MeshRevokeAnswer>;
}

/** No hc on PATH, in the usual folders or chosen: a bare name is what the host was told to run. */
const neverInstalled = (error: unknown): boolean =>
  error instanceof LocalHostStartError &&
  error.failure.code === "hc-binary-missing" &&
  !/[\\/]/.test(error.failure.path ?? "");

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const unavailable = (reason: string): { readonly state: "unavailable"; readonly reason: string } => ({
  state: "unavailable",
  reason,
});
const meshFailed = (reason: string): { readonly refused: "failed"; readonly reason: string } => ({
  refused: "failed",
  reason,
});
const meshJoinFailed = (reason: string, leave?: string): MeshJoinAnswer => ({
  refused: "failed",
  reason,
  ...(leave === undefined ? {} : { leave }),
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
    if (typeof meshId === "string" && typeof hostId === "string") {
      const already: unknown = Reflect.get(result, "already");
      const leave: unknown = Reflect.get(result, "leave");
      return {
        joined: { meshId, hostId },
        ...(already === true ? { already: true } : {}),
        ...(typeof leave === "string" ? { leave } : {}),
      };
    }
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
  onUnavailable: (reason: string, leave?: string) => T,
  tooOldMessage: string,
): T {
  switch (reply.kind) {
    case "ok":
      return parseOk(reply.result);
    case "error":
      return onUnavailable(reply.message === "unknown control request" ? tooOldMessage : reply.message, reply.leave);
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
    readonly onUnavailable: (reason: string, leave?: string) => T;
    readonly tooOldMessage: string;
    /** How this operation starts the bundled host, where it does more than start it. */
    readonly start?: () => Promise<LocalHostEndpoint>;
    /** The answer without a host, where starting one could only refuse; undefined starts it. */
    readonly withoutHost?: (stateDir: string) => T | undefined;
    readonly onStartFailed?: (details: string) => T;
    readonly show?: ((digits: string) => void) | undefined;
  },
): Promise<T> {
  const running = target.runningEndpoint();
  if (running !== undefined) return op.viaEndpoint(running);

  const dir = target.stateDir();
  const ask = (stateDir: string): Promise<RunningHostReply> =>
    requestRunningHost(stateDir, op.control, target.command, op.timeoutMs, undefined, op.show);
  if (dir !== undefined) {
    const reply = await ask(dir);
    if (reply.kind !== "no-host") {
      return mapControlReply(reply, op.parseControl, op.onUnavailable, op.tooOldMessage);
    }
    const answer = op.withoutHost?.(dir);
    if (answer !== undefined) return answer;
  }

  let endpoint: LocalHostEndpoint;
  try {
    endpoint = await (op.start?.() ?? target.startWithoutOffer());
  } catch (error) {
    if (error instanceof LocalHostStartError && error.failure.code === "already-running" && dir !== undefined) {
      const retry = await ask(dir);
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
export function createHostOwner(target: HostOwnerTarget, installCore?: () => Promise<unknown>): HostOwner {
  /**
   * Adding this computer is asking to run terminals on it, as Use this computer is (#4720), so a missing herdr-core is
   * installed on the way (#5262). It happens here because the person's click allows the page one join, not a second.
   */
  const startInstalling = async (): Promise<LocalHostEndpoint> => {
    try {
      return await target.startWithoutOffer();
    } catch (error) {
      if (installCore === undefined || !neverInstalled(error)) throw error;
      await installCore();
      return target.startWithoutOffer();
    }
  };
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
      if (answer.state !== "pending") return answer;
      // Whoever uses an invite is asked for the six digits, and an assistant pairs for MCP only: an older host's offer, which
      // does not say so, is not shown.
      const { asks, mcp } = answer.offer;
      return asks && (request !== "open-agent" || mcp !== undefined) ? answer : unavailable(tooOldMessage);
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
    meshJoin: (link, name, show) =>
      runOwnerOp(target, {
        control: {
          op: "mesh-join",
          target: link,
          fingerprint: undefined,
          name,
          relay: undefined,
          yes: true,
          ask: show !== undefined,
        },
        show,
        timeoutMs: MESH_JOIN_TIMEOUT_MS,
        start: startInstalling,
        viaEndpoint: (endpoint) => requestMeshJoin(endpoint, link, name, undefined, show),
        parseControl: parseMeshJoin,
        onUnavailable: meshJoinFailed,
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
