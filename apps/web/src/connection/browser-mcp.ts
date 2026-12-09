import type { ByteLink } from "@doriface/client";
import { base64urlDecode, secureLink } from "@doriface/crypto";
import { isJsonObject } from "@doriface/protocol";
import { connectRelayClient } from "@doriface/relay-client";
import { BROWSER_DEPS, type RelayDeps } from "./relay-deps.ts";
import { browserSuitePins } from "./suite-pins.ts";
import { resolveRelayTraffic } from "./relay-traffic.ts";
import { isConfigured, type ConnectionSettings } from "./settings.ts";

const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };

export async function openBrowserMcp(
  settings: ConnectionSettings,
  signal: AbortSignal,
  deps: RelayDeps = BROWSER_DEPS,
): Promise<ByteLink> {
  if (settings.mode !== "relay" || settings.viewMember || !isConfigured(settings)) {
    throw new Error("Pair this browser with a host first.");
  }
  signal.throwIfAborted();
  const traffic = resolveRelayTraffic();
  const link = await connectRelayClient({
    relayUrl: settings.relayUrl,
    hostId: settings.hostId,
    bestOf: 1,
    signal,
    ...(traffic === undefined ? {} : { traffic }),
  });
  const close = () => link.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const session = await secureLink(link, {
      role: "initiator",
      hostId: settings.hostId,
      staticKey: await deps.loadDeviceKey(),
      remoteStatic: base64urlDecode(settings.hostKey),
      stream: "mcp",
      recordBatching: true,
      suite: browserSuitePins().quietSuite(settings.hostId),
    });
    browserSuitePins().remember(settings.hostId, session.suiteRecord);
    signal.throwIfAborted();
    return session;
  } catch (error) {
    close();
    throw error;
  } finally {
    signal.removeEventListener("abort", close);
  }
}

/** The host's one MCP tool (apps/host/src/mcp/one-tool.ts): hc's own words in `args`, `{ exitCode, stdout, stderr }` back. */
export const HOST_TOOL = "doriterm";

/** The addresses in `hc ls --json` output; anything else is not a terminal list. */
function terminalAddresses(stdout: string): readonly string[] {
  const listing: unknown = JSON.parse(stdout);
  if (!isJsonObject(listing) || !Array.isArray(listing["terminals"]))
    throw new Error("The host did not return a terminal list.");
  return listing["terminals"].map((term: unknown) => {
    if (!isJsonObject(term) || typeof term["address"] !== "string") throw new Error("Invalid terminal address.");
    return term["address"];
  });
}

export type McpRequest = (method: string, params: object) => Promise<unknown>;

/** One request at a time over an MCP link: each answer is the result of the reply with its id, or the error it failed with. */
export function mcpRequester(link: ByteLink, signal: AbortSignal): McpRequest {
  let id = 0;
  return (method, params) =>
    new Promise<unknown>((resolve, reject) => {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let line = "";
      let bytes = 0;
      const requestId = ++id;
      const abort = () => end(undefined, new Error("MCP request cancelled."));
      const offClose = link.onClose((error) =>
        end(undefined, error ?? new Error("The host closed the MCP connection.")),
      );
      const offData = link.onData((chunk) => {
        try {
          bytes += chunk.length;
          if (bytes > 256 * 1024) throw new Error("MCP reply too large.");
          line += decoder.decode(chunk, { stream: true });
          if (!line.includes("\n")) return;
          const reply: unknown = JSON.parse(line);
          if (!isJsonObject(reply) || reply["jsonrpc"] !== "2.0" || reply["id"] !== requestId || !("result" in reply)) {
            throw new Error("The host did not accept the MCP request.");
          }
          end(reply["result"]);
        } catch (error) {
          end(undefined, error);
        }
      });
      function end(result: unknown, error?: unknown) {
        offData();
        offClose();
        signal.removeEventListener("abort", abort);
        if (error === undefined) resolve(result);
        else reject(error);
      }
      signal.addEventListener("abort", abort, { once: true });
      try {
        signal.throwIfAborted();
        link.send(
          new TextEncoder().encode(
            `${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params: { ...params, _meta: meta } })}\n`,
          ),
        );
      } catch (error) {
        end(undefined, error);
      }
    });
}

/** This one-shot probe asks for a read-only `hc ls`, never a command the host names. */
export async function listBrowserMcpTerminals(link: ByteLink, signal: AbortSignal): Promise<readonly string[]> {
  const request = mcpRequester(link, signal);
  try {
    const discovery = await request("server/discover", {});
    if (
      !isJsonObject(discovery) ||
      !isJsonObject(discovery["capabilities"]) ||
      !("tools" in discovery["capabilities"])
    ) {
      throw new Error("This host does not offer MCP tools.");
    }
    const tools = await request("tools/list", {});
    if (
      !isJsonObject(tools) ||
      !Array.isArray(tools["tools"]) ||
      !tools["tools"].some((t: unknown) => isJsonObject(t) && t["name"] === HOST_TOOL)
    ) {
      throw new Error(`This host does not offer ${HOST_TOOL}.`);
    }
    const answer = await request("tools/call", { name: HOST_TOOL, arguments: { args: ["ls", "--json"] } });
    if (
      !isJsonObject(answer) ||
      answer["isError"] !== false ||
      !isJsonObject(answer["structuredContent"]) ||
      answer["structuredContent"]["exitCode"] !== 0 ||
      typeof answer["structuredContent"]["stdout"] !== "string"
    ) {
      throw new Error("The host did not return a terminal list.");
    }
    return terminalAddresses(answer["structuredContent"]["stdout"]);
  } finally {
    link.close();
  }
}
