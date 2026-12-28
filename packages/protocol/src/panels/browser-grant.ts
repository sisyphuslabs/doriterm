import { isJsonObject, type JsonObject } from "../json.ts";
import type { UiDoc } from "./ui-doc.ts";

/** Where the app that shows a held browser pane listens for its agent: 127.0.0.1 on `port`, from app instance `app`. */
export type BrowserEndpoint = { readonly port: number; readonly app: string };

/**
 * An agent's hold on a browser pane that asks the app to let it drive the page (#3207). Beside the hold's `kind` and
 * `terminal`, the agent writes `key`, the SHA-256 (hex) of a secret only it knows; the app showing the pane answers with
 * `endpoint`. The secret itself is never in the document.
 */
export type BrowserGrant = {
  readonly terminal: string;
  readonly key: string;
  readonly endpoint?: BrowserEndpoint;
  /** The app told the agent that no pane opens now, as the person has a page (#5510). */
  readonly waits?: true;
};

const KEY = /^[0-9a-f]{64}$/;

function readEndpoint(value: unknown): BrowserEndpoint | undefined {
  if (!isJsonObject(value)) return undefined;
  const { port, app } = value;
  return typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 && typeof app === "string"
    ? { port, app }
    : undefined;
}

/** The agent grant held on the pane at `address`, or null when no agent asked to drive it. */
export function grantOf(doc: UiDoc, address: string): BrowserGrant | null {
  const actor = doc.holds[address];
  const holds = doc.raw["holds"];
  const raw = isJsonObject(holds) ? holds[address] : undefined;
  const key = isJsonObject(raw) ? raw["key"] : undefined;
  if (actor?.kind !== "agent" || !isJsonObject(raw) || typeof key !== "string" || !KEY.test(key)) return null;
  const endpoint = readEndpoint(raw["endpoint"]);
  const grant = { terminal: actor.terminal, key };
  if (endpoint !== undefined) return { ...grant, endpoint };
  return raw["waits"] === "person" ? { ...grant, waits: true } : grant;
}

/**
 * The document with `endpoint` answering the grant on `address`, only while that grant still carries `key` (a newer
 * request or a take back in between is left alone); null when nothing changes.
 */
export function withEndpoint(doc: UiDoc, address: string, key: string, endpoint: BrowserEndpoint): JsonObject | null {
  const grant = grantOf(doc, address);
  if (grant?.key !== key) return null;
  if (grant.endpoint?.port === endpoint.port && grant.endpoint.app === endpoint.app) return null;
  return answered(doc, address, { endpoint: { ...endpoint } });
}

/**
 * The document telling the agent that asked with `key` that no pane opens now, as the person has a page (#5510): the hold
 * of that page need not be in this document. Null when it was told already, or that grant is no longer there.
 */
export function withWaits(doc: UiDoc, address: string, key: string): JsonObject | null {
  const grant = grantOf(doc, address);
  if (grant?.key !== key || grant.endpoint !== undefined || grant.waits === true) return null;
  return answered(doc, address, { waits: "person" });
}

/** The document with `answer` in the hold at `address` in place of any earlier one. */
function answered(doc: UiDoc, address: string, answer: JsonObject): JsonObject {
  const holds = isJsonObject(doc.raw["holds"]) ? doc.raw["holds"] : {};
  const { waits: _waits, ...hold } = isJsonObject(holds[address]) ? holds[address] : {};
  return { ...doc.raw, holds: { ...holds, [address]: { ...hold, ...answer } } };
}
