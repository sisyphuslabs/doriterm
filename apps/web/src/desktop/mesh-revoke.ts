import { bridgeMethod } from "./bridge.ts";

/** One machine or browser a revoke names, mirrored from apps/desktop/src/shared/mesh-revoke.ts. */
export interface RevokeRef {
  readonly hostId: string;
  readonly name: string;
}

/** The host's plan (`written: false`) or the revoke it wrote; or why it did not happen, in words to show. */
export type RevokeAnswer =
  | { readonly written: boolean; readonly subjects: readonly RevokeRef[]; readonly clients: readonly RevokeRef[] }
  | { readonly refused: string };

export type MeshRevoke = (member: string, expect?: readonly string[]) => Promise<RevokeAnswer>;

const refsOf = (value: unknown): readonly RevokeRef[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const refs = value.flatMap((entry: unknown) => {
    const hostId = typeof entry === "object" && entry !== null ? Reflect.get(entry, "hostId") : undefined;
    const name = typeof entry === "object" && entry !== null ? Reflect.get(entry, "name") : undefined;
    return typeof hostId === "string" && typeof name === "string" ? [{ hostId, name }] : [];
  });
  return refs.length === value.length ? refs : undefined;
};

const REFUSED: Readonly<Record<string, string>> = {
  gesture: "Click Disconnect again.",
  invalid: "This machine cannot be disconnected from here.",
};

/** The shell's answer, read as an untrusted boundary. */
export function revokeAnswerOf(value: unknown): RevokeAnswer {
  const field = (key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  const written = field("written");
  const subjects = refsOf(field("subjects"));
  const clients = refsOf(field("clients") ?? []);
  if (typeof written === "boolean" && subjects !== undefined && clients !== undefined)
    return { written, subjects, clients };
  const refused = field("refused");
  const reason = field("reason");
  if (typeof refused === "string" && REFUSED[refused] !== undefined) return { refused: REFUSED[refused] };
  return { refused: typeof reason === "string" ? reason : "The desktop app returned no answer." };
}

/**
 * Disconnect a mesh member through this computer's own host (#3439): the signed revoke `doriface-host mesh revoke`
 * writes. Null outside the desktop app or in a shell that predates it.
 */
export function desktopMeshRevoke(scope: object = globalThis): MeshRevoke | null {
  const revoke = bridgeMethod("meshRevoke", scope);
  if (revoke === null) return null;
  return async (member, expect) =>
    revokeAnswerOf(await (expect === undefined ? revoke(member) : revoke(member, [...expect])));
}
