import { isJsonObject, type JsonObject } from "@doriface/protocol";
import { HOST_VERSION } from "../host-types.ts";
import { type Id, MAX_MCP_LINE, readMcpLine, rpcError } from "../mcp/lines.ts";
import { readResourceUri, terminalUri } from "../mcp/subscriptions.ts";
import type { Destination } from "./mcp-roster.ts";

export const encodeLine = (message: object): Uint8Array => new TextEncoder().encode(JSON.stringify(message) + "\n");

/** Keep the host's byte limit even for fragmented UTF-8, independently on each input. */
export function frames(accept: (message: JsonObject) => void) {
  let pending: Uint8Array | undefined;
  let length = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return (bytes: Uint8Array) => {
    for (let start = 0; start < bytes.length;) {
      const lf = bytes.indexOf(10, start);
      const end = lf < 0 ? bytes.length : lf;
      if (length + end - start >= MAX_MCP_LINE) throw new Error("MCP line too long");
      const part = bytes.subarray(start, end);
      if (length > 0 || lf < 0) {
        pending ??= new Uint8Array(MAX_MCP_LINE - 1);
        pending.set(part, length);
        length += part.length;
      }
      if (lf < 0) return;
      const line = length > 0 ? pending?.subarray(0, length) : part;
      length = 0;
      const message: unknown = JSON.parse(decoder.decode(line));
      if (!isJsonObject(message)) throw new Error("invalid MCP message");
      accept(message);
      start = end + 1;
    }
  };
}

type Route =
  | { kind: "local"; reply: object }
  | { kind: "cancel"; id: Id }
  | { kind: "ignore" }
  | { kind: "remote"; target: Destination; id: Id; message: JsonObject; uri?: string | undefined };

const validId = (id: unknown): id is Id =>
  id === null || typeof id === "string" || (typeof id === "number" && Number.isFinite(id));

/** A selector belongs to the command, never to text, argv or a program following --. */
function selectorOf(args: readonly string[]) {
  const end = args.indexOf("--");
  const positions = args
    .slice(0, end < 0 ? args.length : end)
    .flatMap((arg, i) => (arg === "--on" || arg.startsWith("--on=") ? [i] : []));
  const at = positions[0];
  if (at === undefined) return { args };
  const flag = args[at];
  const size = flag === "--on" ? 2 : 1;
  const name = size === 2 ? args[at + 1] : flag?.slice(5);
  if (
    positions.length > 1 ||
    !name ||
    name.startsWith("-") ||
    (at > 1 && !(at === 2 && ["file", "machine", "mesh", "host", "doc", "devices"].includes(args[0] ?? "")))
  )
    return undefined;
  return { name, args: [...args.slice(0, at), ...args.slice(at + size)] };
}

/**
 * The hc verbs whose first operand is a terminal, each with the options it defines that take a separate value (the
 * `--name <VALUE>` lines of `hc <verb> --help`, the same from hc 0.1.17 through 0.1.23). A value is skipped, so it can
 * neither pick the machine nor be rewritten. mcp-route-grammar.hc.test.ts holds this table to the hc under test.
 */
export const TERMINAL_VERBS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    get: [],
    read: ["--lines"],
    send: ["--if", "--timeout"],
    wait: ["--children", "--output", "--timeout"],
    keys: [],
    interrupt: ["--timeout"],
    put: [],
    kill: [],
    rm: [],
    label: [],
    keep: [],
  }).map(([verb, options]) => [verb, new Set(options)]),
);

/** Only the first terminal operand is an address. In particular, never inspect pasted text or a file path. */
function terminalAt(args: readonly string[]) {
  const valueOptions = TERMINAL_VERBS.get(args[0] ?? "");
  if (!valueOptions) return undefined;
  for (let i = 1; i < args.length; i++) {
    const word = args[i] ?? "";
    if (word === "--") return i + 1;
    if (!word.startsWith("-")) return i;
    if (valueOptions.has(word)) i++;
  }
  return undefined;
}

function qualified(word: string | undefined) {
  const match = /^([^/]+)\/([^/]+)$/.exec(word ?? "");
  return match?.[1] && match[2] ? { name: match[1], local: match[2] } : undefined;
}

export function address(args: readonly string[]) {
  const selected = selectorOf(args);
  if (!selected) return undefined;
  const at = terminalAt(selected.args);
  if (at === undefined) return selected;
  const terminal = qualified(selected.args[at]);
  if (!terminal) return selected;
  if (selected.name !== undefined) return undefined;
  return { name: terminal.name, args: selected.args.map((word, i) => (i === at ? terminal.local : word)) };
}

export function route(message: JsonObject, machines: readonly Destination[], defaultId: string): Route {
  const { id, params, method } = message;
  const invalid = (reason: string): Route => ({
    kind: "local",
    reply: rpcError(validId(id) ? id : null, -32602, reason),
  });
  if (message["jsonrpc"] !== "2.0" || typeof method !== "string") return invalid("Invalid Request");
  if (id === undefined) {
    const key = isJsonObject(params) ? params["requestId"] : undefined;
    return method === "notifications/cancelled" && validId(key) ? { kind: "cancel", id: key } : { kind: "ignore" };
  }
  if (!validId(id)) return invalid("Invalid request id");
  let selector: string | undefined;
  let outgoing = message;
  let uri: string | undefined;
  if (method === "resources/read" && isJsonObject(params) && typeof params["uri"] === "string") {
    const terminal = qualified(readResourceUri(params["uri"]));
    if (terminal) {
      selector = terminal.name;
      uri = params["uri"];
      outgoing = { ...message, params: { ...params, uri: terminalUri(terminal.local) } };
    }
  }
  if (method === "server/discover" || method === "tools/list" || method === "tools/call") {
    const line = readMcpLine(encodeLine(message), HOST_VERSION, [], true);
    if (line.kind === "reply") return { kind: "local", reply: line.reply };
    if (line.kind !== "one" || !isJsonObject(params) || !isJsonObject(params["arguments"]))
      return invalid("Invalid tool call");
    const addressed = address(line.args);
    if (!addressed) return invalid("Use one --on <machine> before the command or immediately after its verb");
    selector = addressed.name;
    outgoing = { ...message, params: { ...params, arguments: { ...params["arguments"], args: addressed.args } } };
  }
  const targets = machines.filter((m) =>
    selector === undefined ? m.hostId === defaultId : m.hostId === selector || m.name === selector,
  );
  const target = targets[0];
  if (!target || targets.length !== 1) return invalid("Unknown or ambiguous MCP machine. Use a current mesh host ID.");
  return { kind: "remote", target, id, message: outgoing, uri };
}
