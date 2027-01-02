import type { JsonObject } from "@doriface/protocol";
import { type Message, readBody, readMessage, Refusal } from "./message.ts";
import type { Call } from "./record.ts";

/** What one assistant may reach: a machine, under the name the person approved. */
export interface Grant {
  readonly hostId: string;
  readonly agent: string;
}

export interface EndpointDeps {
  /** This Worker's own address, and where a person signs in. */
  readonly origin: string;
  readonly signIn: string;
  /** The grant a token stands for. */
  readonly grantOf: (token: string) => Promise<Grant | undefined>;
  /** Passes one message to the grant's machine and gives back its answer (#2781). */
  readonly reach: (grant: Grant, message: JsonObject, signal: AbortSignal) => Promise<JsonObject>;
  readonly record: (call: Call) => Promise<void>;
  readonly now?: () => number;
}

const METADATA = "/.well-known/oauth-protected-resource";
const encoder = new TextEncoder();

/**
 * MCP by URL (#2780): one address that takes one JSON-RPC message per POST. A message and its answer live in memory for
 * that one call. They reach the grant's machine and the caller, and nothing else: no record, no store, no error text.
 */
export function createEndpoint(deps: EndpointDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === METADATA && request.method === "GET")
      return Response.json({
        resource: deps.origin,
        authorization_servers: [deps.signIn],
        bearer_methods_supported: ["header"],
      });
    if (pathname !== "/") return new Response(null, { status: 404 });

    const startedAt = now();
    const seen: { grant?: Grant | undefined; message?: Message; requestBytes: number } = { requestBytes: 0 };
    const answer = async (status: number, body?: object, more: Record<string, string> = {}): Promise<Response> => {
      const bytes = body === undefined ? undefined : encoder.encode(JSON.stringify(body));
      await deps.record({
        grant: seen.grant,
        method: seen.message?.method,
        tool: seen.message?.method === "tools/call" ? seen.message.target : undefined,
        status,
        requestBytes: seen.requestBytes,
        replyBytes: bytes?.byteLength ?? 0,
        milliseconds: now() - startedAt,
      });
      const type = bytes === undefined ? {} : { "content-type": "application/json" };
      return new Response(bytes ?? null, { status, headers: { ...headers, ...type, ...more } });
    };
    const refuse = ({ status, code, message, id, data }: Refusal): Promise<Response> =>
      answer(status, { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });

    try {
      // An assistant sends no Origin; a web page does, and no page may call this address.
      const page = request.headers.get("origin");
      if (page !== null && page !== deps.origin) return await answer(403);
      if (request.method !== "POST") return await answer(405, undefined, { allow: "POST" });
      const token = /^Bearer ([\w.~+/-]+=*)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
      seen.grant = token === undefined ? undefined : await deps.grantOf(token);
      // Before the body is read: nobody without a grant has anything read or parsed here.
      if (seen.grant === undefined)
        return await answer(401, undefined, {
          "www-authenticate": `Bearer resource_metadata="${deps.origin}${METADATA}"`,
        });
      const bytes = await readBody(request);
      seen.requestBytes = bytes.byteLength;
      seen.message = readMessage(bytes, request.headers);
      return await answer(200, await deps.reach(seen.grant, seen.message.body, request.signal));
    } catch (error) {
      // Any other error may carry what was being handled, so the caller learns only that the call did not go through.
      return refuse(
        error instanceof Refusal
          ? error
          : new Refusal(502, -32603, "The machine could not be reached", seen.message?.id ?? null),
      );
    }
  };
}
