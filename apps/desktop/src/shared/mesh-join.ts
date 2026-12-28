/** Renderer to main: join this computer's own host to another host's mesh as a machine (#3416). */
export const MeshJoinChannel = {
  meshJoin: "doriface:mesh-join",
  /** Main to renderer: the six digits a join waits with, to type on the inviting computer. */
  digits: "doriface:mesh-join-digits",
} as const;

/**
 * What the join did: this computer's host is a member of `meshId` now (`already: true` when it was before, so nothing
 * changed), or why not. `leave` is the host's own command that leaves that mesh, sent with `already` or a refusal on hosts
 * that know it; older hosts send none. `invalid` is anything but a machine invite (`doriface://pair#…&m=1`); `gesture` is
 * a call that did not follow the person's own click or key; `other-host` is an invite of another computer than the one
 * the page named; `failed` carries the host's reason (the invite was used or expired, this host is in a mesh already).
 */
export type MeshJoinAnswer =
  | {
      readonly joined: { readonly meshId: string; readonly hostId: string };
      readonly already?: true;
      readonly leave?: string;
    }
  | { readonly refused: "invalid" | "gesture" | "other-host" }
  | { readonly refused: "failed"; readonly reason: string; readonly leave?: string };

export function isMeshJoinAnswer(value: unknown): value is MeshJoinAnswer {
  if (typeof value !== "object" || value === null) return false;
  const leave: unknown = Reflect.get(value, "leave");
  if (leave !== undefined && typeof leave !== "string") return false;
  const joined: unknown = Reflect.get(value, "joined");
  if (typeof joined === "object" && joined !== null) {
    if (typeof Reflect.get(joined, "meshId") !== "string" || typeof Reflect.get(joined, "hostId") !== "string")
      return false;
    const already: unknown = Reflect.get(value, "already");
    return already === undefined || already === true;
  }
  const refused: unknown = Reflect.get(value, "refused");
  if (refused === "invalid" || refused === "gesture" || refused === "other-host") return true;
  return refused === "failed" && typeof Reflect.get(value, "reason") === "string";
}

/** The computer an invite has to come from: the host the page is connected to, by the key its session was opened with. */
export interface InvitingHost {
  readonly hostId: string;
  /** base64url of its Noise static key. */
  readonly hostKey: string;
}

export interface MeshJoinBridge {
  /** Hears the digits of the join that runs now, when the inviting computer asks for them; returns the way to stop. */
  onMeshJoinDigits(listener: (digits: string) => void): () => void;
  /** `from` is named when the invite was not given by the person: then only that computer's own invite joins. */
  meshJoin(link: string, name?: string, from?: InvitingHost): Promise<MeshJoinAnswer>;
}
