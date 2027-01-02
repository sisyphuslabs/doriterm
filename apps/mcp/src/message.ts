import type { JsonObject } from "@doriface/protocol";

export const VERSION = "2026-07-28";
const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
/** The same limit as one MCP line on the host (apps/host/src/mcp/lines.ts), its line end included. */
export const MAX_BODY = 256 * 1024 - 1;

export type Id = string | number | null;

/** Why a message is refused. The texts are fixed: none repeats what the request said. */
export class Refusal extends Error {
  override readonly name = "Refusal";
  readonly status: number;
  readonly code: number;
  readonly id: Id;
  readonly data: JsonObject | undefined;

  constructor(status: number, code: number, message: string, id: Id = null, data?: JsonObject) {
    super(message);
    this.status = status;
    this.code = code;
    this.id = id;
    this.data = data;
  }
}

export interface Message {
  readonly id: Id;
  readonly method: string;
  /** What the call names: a tool, a prompt or a resource. */
  readonly target: string | undefined;
  readonly body: JsonObject;
}

const TARGETS: Readonly<Record<string, "name" | "uri">> = {
  "tools/call": "name",
  "prompts/get": "name",
  "resources/read": "uri",
};

/** The body, read up to the limit and no further. */
export async function readBody(request: Request): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of request.body ?? []) {
    length += chunk.byteLength;
    if (length > MAX_BODY) throw new Refusal(413, -32600, "The request is too large");
    chunks.push(chunk);
  }
  const body = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** One JSON-RPC request whose headers say what its body says (Streamable HTTP, "Server Validation"). */
export function readMessage(bytes: Uint8Array, headers: Headers): Message {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Refusal(400, -32700, "Parse error");
  }
  if (!isJsonObject(body) || body["jsonrpc"] !== "2.0" || typeof body["method"] !== "string")
    throw new Refusal(400, -32600, "Invalid Request");
  const { id, method } = body;
  // This revision has no notification a client sends over HTTP.
  if (id !== null && typeof id !== "string" && !(typeof id === "number" && Number.isFinite(id)))
    throw new Refusal(400, -32600, "Invalid Request");
  const params = isJsonObject(body["params"]) ? body["params"] : {};
  const meta = isJsonObject(params["_meta"]) ? params["_meta"] : {};
  const version = meta[VERSION_KEY];
  const field = TARGETS[method];
  const named = field === undefined ? undefined : params[field];
  const target = typeof named === "string" ? named : undefined;

  const same = (name: string, given: string | null, value: unknown): void => {
    if (given === null || given !== value) throw new Refusal(400, -32020, `Header mismatch: ${name}`, id);
  };
  same("MCP-Protocol-Version", headers.get("mcp-protocol-version"), version);
  if (version !== VERSION) {
    // The answer names the version asked for; anything that is not one is left out.
    const requested = /^\d{4}-\d{2}-\d{2}$/.test(String(version)) ? String(version) : "";
    throw new Refusal(400, -32022, "Unsupported protocol version", id, { supported: [VERSION], requested });
  }
  same("Mcp-Method", headers.get("mcp-method"), method);
  if (field !== undefined) same("Mcp-Name", decoded(headers.get("mcp-name")), target);
  return { id, method, target, body };
}

/** A header value as it was before a client encoded it (Streamable HTTP, "Value Encoding"); null when it is damaged. */
function decoded(value: string | null): string | null {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value ?? "")?.[1];
  if (encoded === undefined) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.fromBase64(encoded));
  } catch {
    return null;
  }
}

/** Kept here: the job that deploys this Worker installs nothing, so only types come from the workspace. */
function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
