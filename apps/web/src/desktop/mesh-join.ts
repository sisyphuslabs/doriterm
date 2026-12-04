import { bridgeMethod } from "./bridge.ts";

/** What joining this computer's host did (#3416), mirrored from apps/desktop/src/shared/mesh-join.ts. */
export type MeshJoinAnswer =
  | { readonly joined: { readonly meshId: string } }
  | { readonly refused: "invalid" | "gesture" | "failed"; readonly reason?: string };

const answerOf = (value: unknown): MeshJoinAnswer => {
  const field = (key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  const joined = field("joined");
  const meshId = typeof joined === "object" && joined !== null ? Reflect.get(joined, "meshId") : undefined;
  if (typeof meshId === "string") return { joined: { meshId } };
  const refused = field("refused");
  const reason = field("reason");
  if (refused === "invalid" || refused === "gesture") return { refused };
  return { refused: "failed", reason: typeof reason === "string" ? reason : "the desktop app returned no answer" };
};

/**
 * Join this computer: the desktop app's own host joins the invite's mesh as a machine, so the mesh reaches its
 * terminals (#3416); it takes its core's name in the mesh, as `install.sh` does. Null outside the desktop app or in a
 * shell that predates it.
 */
export function desktopMeshJoin(scope: object = globalThis): ((link: string) => Promise<MeshJoinAnswer>) | null {
  const join = bridgeMethod("meshJoin", scope);
  if (join === null) return null;
  return async (link) => answerOf(await join(link));
}

/** Words for a refusal; null when this computer joined. */
export function meshJoinProblem(answer: MeshJoinAnswer): string | null {
  if (!("refused" in answer)) return null;
  if (answer.refused === "gesture") return "Click Join this computer again.";
  if (answer.refused === "invalid") return "This invite does not add a computer. Ask for one from the Computer tab.";
  return answer.reason ?? "This computer's host could not join.";
}
