import {
  encodeRequest,
  HC_VERSION_FLOOR,
  HcRpcError,
  isJsonObject,
  JsonRpcParseError,
  LineDecoder,
  meetsHcFloor,
  parseJson,
  parseJsonRpc,
  type HelloResult,
  type JsonValue,
} from "@doriface/protocol";
import { HcCoreMismatchError, HcHandshakeError } from "./errors.ts";
import { GENERATION } from "./generation.ts";

export { GENERATION };

/**
 * The methods the workspace cannot run without, as herdr-app gates its own (`USES`): a core build without one of them
 * is named as a mismatch at the handshake, instead of failing later on the first call that needs it (#651).
 */
export const USES: readonly string[] = [
  "terminal.run",
  "terminal.list",
  "terminal.get",
  "terminal.kill",
  "terminal.label",
  "terminal.attach",
  "terminal.read",
  "terminal.keys",
  "doc.get",
  "doc.set",
  "events.subscribe",
  // The workspace lists the machines as it starts (apps/web/src/workspace/use-machines.ts).
  "machine.list",
];

const HELLO_ID = 0;

/** The exact first bytes `hc attach` sends: a plain-mode JSON line asking for the framed upgrade. */
export const HELLO_REQUEST_LINE = `${encodeRequest(HELLO_ID, "hello", { framed: true })}\n`;

export type HelloStep =
  { readonly done: false } | { readonly done: true; readonly hello: HelloResult; readonly framedBytes: Uint8Array };

/**
 * Reads plain-mode lines until the hello reply. Lines that are not that reply (an ssh banner on
 * a remote `hc connect`) are skipped. Every byte after the reply's LF is already framed.
 */
export class HelloReader {
  readonly #lines = new LineDecoder();

  push(chunk: Uint8Array): HelloStep {
    let input = chunk;
    for (;;) {
      const [line] = this.#lines.push(input, 1);
      input = new Uint8Array(0);
      if (line === undefined) return { done: false };
      const hello = helloFromLine(line);
      if (hello !== undefined) return { done: true, hello, framedBytes: this.#lines.takeBuffered() };
    }
  }
}

function helloFromLine(line: string): HelloResult | undefined {
  if (line.trim() === "") return undefined;
  let message;
  try {
    message = parseJsonRpc(line);
  } catch (error) {
    if (!(error instanceof JsonRpcParseError)) throw error;
    const startup = startupError(line);
    if (startup !== undefined) throw startup;
    return undefined;
  }
  if ((message.kind !== "success" && message.kind !== "failure") || message.id !== HELLO_ID) return undefined;
  if (message.kind === "failure") throw new HcRpcError(message.error);
  const result = message.result;
  const generation = isJsonObject(result) ? result["generation"] : undefined;
  if (typeof generation === "number" && generation > GENERATION) {
    throw new HcCoreMismatchError({ kind: "core-newer", generation });
  }
  if (typeof generation === "number" && generation < GENERATION) {
    throw new HcCoreMismatchError({ kind: "core-older", generation, need: HC_VERSION_FLOOR });
  }
  if (generation !== GENERATION) {
    throw new HcHandshakeError(`core speaks protocol generation ${String(generation)}, this client ${GENERATION}`);
  }
  if (!isHelloResult(result)) throw new HcHandshakeError("hello reply is not a HelloResult");
  if (!meetsHcFloor(result.version)) {
    throw new HcCoreMismatchError({ kind: "core-too-old", version: result.version, need: HC_VERSION_FLOOR });
  }
  const missing = USES.filter((method) => !result.methods.includes(method));
  if (missing.length > 0)
    throw new HcCoreMismatchError({ kind: "core-missing", methods: missing, need: HC_VERSION_FLOOR });
  if (!result.framed) throw new HcHandshakeError("core did not switch to framed mode");
  return result;
}

/** `hc connect` reports its own failures (no core, socket path too long) as `{"error":{kind,message,hint}}`. */
function startupError(line: string): HcRpcError | undefined {
  let value: JsonValue;
  try {
    value = parseJson(line);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const error = isJsonObject(value) ? value["error"] : undefined;
  if (!isJsonObject(error) || typeof error["message"] !== "string") return undefined;
  return new HcRpcError({ code: -32000, message: error["message"], data: error });
}

function isCoreInfo(value: unknown): boolean {
  return isJsonObject(value) && typeof value["id"] === "string" && typeof value["name"] === "string";
}

function isHelloResult(value: unknown): value is HelloResult {
  if (!isJsonObject(value)) return false;
  const features = value["features"];
  const methods = value["methods"];
  return (
    typeof value["generation"] === "number" &&
    typeof value["version"] === "string" &&
    isCoreInfo(value["core"]) &&
    typeof value["framed"] === "boolean" &&
    Array.isArray(features) &&
    features.every((feature) => typeof feature === "string") &&
    Array.isArray(methods) &&
    methods.every((method) => typeof method === "string")
  );
}
