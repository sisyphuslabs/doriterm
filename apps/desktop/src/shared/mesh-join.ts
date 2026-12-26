/** Renderer to main: join this computer's own host to another host's mesh as a machine (#3416). */
export const MeshJoinChannel = {
  meshJoin: "doriface:mesh-join",
} as const;

/**
 * What the join did: this computer's host is a member of `meshId` now (`already: true` when it was before, so nothing
 * changed), or why not. `leave` is the host's own command that leaves that mesh, sent with `already` or a refusal on hosts
 * that know it; older hosts send none. `invalid` is anything but a machine invite (`doriface://pair#…&m=1`); `gesture` is
 * a call that did not follow the person's own click or key; `refused` carries the host's reason (the invite was used or
 * expired, this host is in a mesh already).
 */
export type MeshJoinAnswer =
  | {
      readonly joined: { readonly meshId: string; readonly hostId: string };
      readonly already?: true;
      readonly leave?: string;
    }
  | { readonly refused: "invalid" | "gesture" }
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
  if (refused === "invalid" || refused === "gesture") return true;
  return refused === "failed" && typeof Reflect.get(value, "reason") === "string";
}

export interface MeshJoinBridge {
  meshJoin(link: string, name?: string): Promise<MeshJoinAnswer>;
}
