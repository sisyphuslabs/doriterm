import { MCP_SCOPES, type McpScope } from "@doriface/protocol";

export const SCOPES = MCP_SCOPES;
export type Scope = McpScope;

/** What `act` comes to: a command runs as this user, whom the host cannot hold to less than this user may do. */
export const ACT_MEANS = "act runs commands as you: with it, an assistant can do whatever you can do on this computer";

/** What a session holds when no pairing gave it more. */
export const DEFAULT_SCOPES: readonly Scope[] = ["read"];

/** The scopes `value` lists, `read` always among them; anything this host does not know is refused. */
export function scopesOf(value: unknown): readonly Scope[] {
  const listed: readonly unknown[] = Array.isArray(value) ? value : [value];
  const unknown = listed.filter((entry) => !SCOPES.some((scope) => scope === entry));
  if (unknown.length > 0) throw new Error(`unknown MCP scope: ${unknown.map(String).join(", ")}`);
  return SCOPES.filter((scope) => scope === "read" || listed.includes(scope));
}
