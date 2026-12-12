/** Renderer to main: join this computer's own host to another host's mesh as a machine (#3416). */
export const MeshJoinChannel = {
  meshJoin: "doriface:mesh-join",
} as const;

/**
 * What the join did: this computer's host is a member of `meshId` now, or why not. `invalid` is anything but a machine
 * invite (`doriface://pair#…&m=1`); `gesture` is a call that did not follow the person's own click or key; `refused`
 * carries the host's reason (the invite was used or expired, this host is in a mesh already).
 */
export type MeshJoinAnswer =
  | { readonly joined: { readonly meshId: string; readonly hostId: string } }
  | { readonly refused: "invalid" | "gesture" }
  | { readonly refused: "failed"; readonly reason: string };

export function isMeshJoinAnswer(value: unknown): value is MeshJoinAnswer {
  if (typeof value !== "object" || value === null) return false;
  const joined: unknown = Reflect.get(value, "joined");
  if (typeof joined === "object" && joined !== null) {
    return typeof Reflect.get(joined, "meshId") === "string" && typeof Reflect.get(joined, "hostId") === "string";
  }
  const refused: unknown = Reflect.get(value, "refused");
  return (
    refused === "invalid" ||
    refused === "gesture" ||
    (refused === "failed" && typeof Reflect.get(value, "reason") === "string")
  );
}

export interface MeshJoinBridge {
  meshJoin(link: string, name?: string): Promise<MeshJoinAnswer>;
}
