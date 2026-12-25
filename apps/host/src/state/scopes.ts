/**
 * What an MCP session may do on this host: look at terminals and state, read files, change things, manage the mesh. Each
 * is for this machine; with `machines` they hold for the machines connected to it too.
 */
export const SCOPES = ["read", "files", "act", "mesh", "machines"] as const;
export type Scope = (typeof SCOPES)[number];

/** What a session holds when no pairing gave it more. */
export const DEFAULT_SCOPES: readonly Scope[] = ["read"];

/** The scopes `value` lists, `read` always among them; anything this host does not know is refused. */
export function scopesOf(value: unknown): readonly Scope[] {
  const listed: readonly unknown[] = Array.isArray(value) ? value : [value];
  const unknown = listed.filter((entry) => !SCOPES.some((scope) => scope === entry));
  if (unknown.length > 0) throw new Error(`unknown MCP scope: ${unknown.map(String).join(", ")}`);
  return SCOPES.filter((scope) => scope === "read" || listed.includes(scope));
}
