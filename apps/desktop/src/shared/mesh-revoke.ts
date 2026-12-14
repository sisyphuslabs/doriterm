/** Renderer to main: preview or write the revoke of one mesh member on this computer's own host (#3439). */
export const MeshRevokeChannel = {
  meshRevoke: "doriface:mesh-revoke",
} as const;

export interface MeshRevokeRef {
  readonly hostId: string;
  readonly name: string;
}

/**
 * What the host answered: the plan (`written: false`, who leaves with it) or the revoke it wrote. `invalid` is a member or
 * expect list in the wrong shape, `gesture` a write that did not follow the person's own click or key, and `failed`
 * carries the host's reason (in no mesh, the member is this host, the mesh changed since the preview).
 */
export type MeshRevokeAnswer =
  | {
      readonly written: boolean;
      readonly subjects: readonly MeshRevokeRef[];
      readonly clients: readonly MeshRevokeRef[];
    }
  | { readonly refused: "invalid" | "gesture" }
  | { readonly refused: "failed"; readonly reason: string };

const isRef = (value: unknown): value is MeshRevokeRef =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "hostId") === "string" &&
  typeof Reflect.get(value, "name") === "string";

const isRefs = (value: unknown): value is readonly MeshRevokeRef[] => Array.isArray(value) && value.every(isRef);

export function isMeshRevokeAnswer(value: unknown): value is MeshRevokeAnswer {
  if (typeof value !== "object" || value === null) return false;
  const refused: unknown = Reflect.get(value, "refused");
  if (refused === "invalid" || refused === "gesture") return true;
  if (refused === "failed") return typeof Reflect.get(value, "reason") === "string";
  return (
    typeof Reflect.get(value, "written") === "boolean" &&
    isRefs(Reflect.get(value, "subjects")) &&
    isRefs(Reflect.get(value, "clients"))
  );
}

export interface MeshRevokeBridge {
  /** Without `expect` a preview that writes nothing; with the hostIds the preview named, the revoke itself. */
  meshRevoke(member: string, expect?: readonly string[]): Promise<MeshRevokeAnswer>;
}
