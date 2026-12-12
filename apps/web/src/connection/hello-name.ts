import type { MemberEntry } from "./mesh-connections.ts";
import type { HcConnection } from "@doriface/client";

/**
 * The name a host gave itself in its hello, or `""` when it gave none: Settings names a host by this while it answers, and a
 * session must never fail over a name it could not read (#496).
 */
export function helloName(connection: HcConnection): string {
  const hello: { readonly core?: { readonly name?: string } } | undefined = connection.hello;
  return hello?.core?.name ?? "";
}

/** The UI may still be showing a dropped session or a background member after the selection changed (#1902). */
export function attachedMachineName(connection: HcConnection, entries: readonly MemberEntry[]): string {
  const member = entries.find(({ state }) =>
    state.phase === "open" ? state.connection === connection : "stale" in state && state.stale === connection,
  );
  if (member?.target.meshId !== undefined && member.target.hostName !== "") return member.target.hostName;
  return helloName(connection);
}
