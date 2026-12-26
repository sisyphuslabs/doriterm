import { base64urlEncode, buildPairingDeepLink, PAIRING_DEEP_LINK_PREFIX, parsePairingLink } from "@doriface/crypto";
import { inviteLink } from "../config/invite-link.ts";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import type { MeshJoinAnswer } from "../shared/mesh-join.ts";
import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";
import { pairEndpointUrl } from "./pair-offer.ts";

/** A join runs the pairing handshake and the join exchange over the relay: far longer than an offer takes to open. */
const JOIN_TIMEOUT_MS = 120_000;

/** The machine invite `candidate` names, rebuilt from its parsed values; undefined for anything else (a device invite). */
export function machineInvite(candidate: unknown): string | undefined {
  if (typeof candidate !== "string") return undefined;
  const link = inviteLink(candidate);
  if (link === undefined) return undefined;
  const parsed = parsePairingLink(`${PAIRING_DEEP_LINK_PREFIX}${link.slice(link.indexOf("#"))}`);
  return parsed.mesh === true ? buildPairingDeepLink(parsed) : undefined;
}

/**
 * Whether the machine invite `link` is the own one of the computer `from` names: both its host id and the key the
 * handshake will prove. Anything but an id and a key names no computer.
 */
export function invitedBy(link: string, from: unknown): boolean {
  const field = (key: string): unknown =>
    typeof from === "object" && from !== null ? Reflect.get(from, key) : undefined;
  const { hostId, noiseStaticPub } = parsePairingLink(link);
  return field("hostId") === hostId && field("hostKey") === base64urlEncode(noiseStaticPub);
}

/** Asks this computer's host to join the invite's mesh, over the token-guarded loopback gateway (#3416). */
export async function requestMeshJoin(
  endpoint: LocalHostEndpoint,
  link: string,
  name: string | undefined,
  timeoutMs = JOIN_TIMEOUT_MS,
): Promise<MeshJoinAnswer> {
  const url = new URL(pairEndpointUrl(endpoint));
  url.pathname = "/v1/mesh/join";
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
      body: JSON.stringify(name === undefined ? { link } : { link, name }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { refused: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  if (response.status === 404) return { refused: "failed", reason: "This computer's host is too old to join a mesh." };
  const body: unknown = await response.json().catch(() => null);
  const field = (key: string): unknown =>
    typeof body === "object" && body !== null ? Reflect.get(body, key) : undefined;
  const meshId = field("meshId");
  const hostId = field("hostId");
  if (response.ok && typeof meshId === "string" && typeof hostId === "string") {
    const already = field("already");
    const leave = field("leave");
    return {
      joined: { meshId, hostId },
      ...(already === true ? { already: true } : {}),
      ...(typeof leave === "string" ? { leave } : {}),
    };
  }
  const reason = field("error");
  const leave = field("leave");
  return {
    refused: "failed",
    reason: typeof reason === "string" ? reason : `This computer's host answered ${response.status}.`,
    ...(typeof leave === "string" ? { leave } : {}),
  };
}

export interface MeshJoinIpcDeps {
  readonly origin: string;
  /** The page's own click or key just before, as the main process saw it; used up either way (#2656). */
  readonly takeGesture: (contentsId: number) => boolean;
  readonly join: (link: string, name: string | undefined) => Promise<MeshJoinAnswer>;
}

/**
 * Join this computer (#3416): only the app's page, only right after the person's own click or key, and only a machine
 * invite, so no script in the page can add this computer to a mesh on its own. An invite the page found by itself names
 * the computer it is connected to (`from`), and joins only when it is that computer's own: checked before anything is
 * installed or dialed.
 */
export function meshJoinHandler(
  deps: MeshJoinIpcDeps,
): (event: IpcSender, candidate: unknown, name: unknown, from?: unknown) => Promise<MeshJoinAnswer> {
  return async (event, candidate, name, from) => {
    assertAppFrame(event, deps.origin);
    const id = event.sender?.id;
    if (id === undefined || !deps.takeGesture(id)) return { refused: "gesture" };
    const link = machineInvite(candidate);
    if (link === undefined || (name !== undefined && typeof name !== "string")) return { refused: "invalid" };
    if (from !== undefined && !invitedBy(link, from)) return { refused: "other-host" };
    return deps.join(link, name);
  };
}
