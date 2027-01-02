import type { LocalHostEndpoint } from "../shared/bridge.ts";
import { isMeshRevokeAnswer, type MeshRevokeAnswer } from "../shared/mesh-revoke.ts";
import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";
import { pairEndpointUrl } from "./pair-offer.ts";
import { messageOf } from "@doriface/protocol";

/** A revoke is signed and pushed to the members it can reach: longer than a list, far shorter than a join. */
const REVOKE_TIMEOUT_MS = 30_000;

/** A mesh name or hostId, as `doriface-host mesh revoke` takes one; anything else never reaches the host. */
const MEMBER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Asks this computer's host to preview or write a member's revoke, over the token-guarded loopback gateway (#3439). */
export async function requestMeshRevoke(
  endpoint: LocalHostEndpoint,
  member: string,
  expect: readonly string[] | undefined,
  timeoutMs = REVOKE_TIMEOUT_MS,
): Promise<MeshRevokeAnswer> {
  const url = new URL(pairEndpointUrl(endpoint));
  url.pathname = "/v1/mesh/revoke";
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
      body: JSON.stringify(expect === undefined ? { member } : { member, expect }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { refused: "failed", reason: messageOf(error) };
  }
  if (response.status === 404)
    return { refused: "failed", reason: "This computer's host is too old to disconnect a machine." };
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const plan = typeof body === "object" && body !== null ? body : {};
    const answer = {
      written: Reflect.get(plan, "written"),
      subjects: Reflect.get(plan, "subjects"),
      clients: Reflect.get(plan, "clients") ?? [],
    };
    if (isMeshRevokeAnswer(answer)) return answer;
    return { refused: "failed", reason: "This computer's host sent a revoke answer this app does not understand." };
  }
  const reason = typeof body === "object" && body !== null ? Reflect.get(body, "error") : undefined;
  return {
    refused: "failed",
    reason: typeof reason === "string" ? reason : `This computer's host answered ${response.status}.`,
  };
}

export interface MeshRevokeIpcDeps {
  readonly origin: string;
  readonly takeGesture: (contentsId: number) => boolean;
  readonly revoke: (member: string, expect: readonly string[] | undefined) => Promise<MeshRevokeAnswer>;
}

/**
 * Disconnect a machine (#3439): only the app's page, and the write only right after the person's own click or key, so
 * no script in the page can take a machine out of the mesh on its own. A preview writes nothing and needs no gesture.
 */
export function meshRevokeHandler(
  deps: MeshRevokeIpcDeps,
): (event: IpcSender, member: unknown, expect: unknown) => Promise<MeshRevokeAnswer> {
  return async (event, member, expect) => {
    assertAppFrame(event, deps.origin);
    if (typeof member !== "string" || !MEMBER.test(member)) return { refused: "invalid" };
    if (expect === undefined) return deps.revoke(member, undefined);
    if (
      !Array.isArray(expect) ||
      expect.length === 0 ||
      !expect.every((id) => typeof id === "string" && MEMBER.test(id))
    )
      return { refused: "invalid" };
    const id = event.sender?.id;
    if (id === undefined || !deps.takeGesture(id)) return { refused: "gesture" };
    return deps.revoke(member, expect);
  };
}
