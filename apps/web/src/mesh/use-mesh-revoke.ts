import { isJsonObject } from "@doriface/protocol";
import { useMemo } from "react";
import { HOST_TOOL, mcpRequester, openBrowserMcp } from "../connection/browser-mcp.ts";
import { isConfigured, type ConnectionSettings } from "../connection/settings.ts";
import { useConnectionSettings } from "../connection/store.ts";
import { desktopMeshRevoke, type MeshRevoke, revokeAnswerOf } from "../desktop/mesh-revoke.ts";

/** A revoke is signed and pushed to the members the host reaches; the page waits no longer than the shell does. */
const REVOKE_TIMEOUT_MS = 30_000;

/** `doriterm mesh revoke` as the host's one MCP tool takes it (apps/host/src/mcp/one-tool.ts, planMesh). */
export const revokeArgs = (member: string, expect: readonly string[] | undefined): readonly string[] =>
  expect === undefined ? ["mesh", "revoke", member] : ["mesh", "revoke", member, "--yes", "--expect", expect.join(",")];

/** The tool's answer: the host's plan or revoke as structured content, or its refusal's message. */
export function mcpRevokeAnswer(result: unknown): ReturnType<typeof revokeAnswerOf> {
  if (!isJsonObject(result)) return { refused: "The host did not answer the disconnect." };
  const content = result["structuredContent"];
  if (result["isError"] === true) {
    const message = isJsonObject(content) ? content["message"] : undefined;
    return { refused: typeof message === "string" ? message : "The host refused the disconnect." };
  }
  return revokeAnswerOf(content);
}

/** The same signed revoke through the paired host's MCP stream, for a browser or phone with no desktop shell. */
function mcpMeshRevoke(settings: ConnectionSettings): MeshRevoke {
  return async (member, expect) => {
    const signal = AbortSignal.timeout(REVOKE_TIMEOUT_MS);
    try {
      const link = await openBrowserMcp(settings, signal);
      try {
        const request = mcpRequester(link, signal);
        await request("server/discover", {});
        const args = revokeArgs(member, expect);
        return mcpRevokeAnswer(await request("tools/call", { name: HOST_TOOL, arguments: { args } }));
      } finally {
        link.close();
      }
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
  };
}

/**
 * How this page disconnects a mesh member (#3439): through this computer's own host in the desktop app, else through
 * the paired host's MCP tool; null for a page that reaches its host neither way (a view member, a loopback browser).
 */
export function useMeshRevoke(): MeshRevoke | null {
  const settings = useConnectionSettings();
  return useMemo(() => {
    const desktop = desktopMeshRevoke();
    if (desktop !== null) return desktop;
    if (settings.mode !== "relay" || settings.viewMember || !isConfigured(settings)) return null;
    return mcpMeshRevoke(settings);
  }, [settings]);
}
