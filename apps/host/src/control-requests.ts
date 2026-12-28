import { isRecord } from "./state/files.ts";
import { type Scope, scopesOf } from "./state/scopes.ts";

/** What the link in an invite's file is made of beside the host's own keys. */
export interface LinkForm {
  readonly relay: string;
  readonly webOrigin?: string | undefined;
}

/** One request line on `host.sock` (section 10.1 lists the mesh operations). */
export type ControlRequest =
  /** One offer for `doriface-host pair`; with `mcp`, for a device that opens MCP only and may do what it lists. */
  | {
      readonly op: "pair";
      readonly mcp?: readonly Scope[] | undefined;
      readonly auto?: boolean | undefined;
      readonly link?: LinkForm | undefined;
    }
  /** What `doriface-host pair` waits on: the device that asks to connect, or one whose app is too old to wait. */
  | { readonly op: "pair-next" }
  /** The desktop app on a machine whose host runs as a service (#2805): one device offer, as the app's own `/v1/pair`. */
  | { readonly op: "pair-offer" }
  | { readonly op: "pair-state" }
  | { readonly op: "pair-open"; readonly agent?: boolean | undefined }
  | { readonly op: "audit-status" }
  | { readonly op: "devices-list" }
  | { readonly op: "device-revoke"; readonly id: string }
  | { readonly op: "devices-changed" }
  | { readonly op: "mcp-state" }
  | { readonly op: "mcp-set"; readonly enabled: boolean }
  | { readonly op: "mcp-changed" }
  | { readonly op: "mcp-status" }
  | { readonly op: "mesh-changed" }
  | { readonly op: "mesh-status" }
  | { readonly op: "relay-usage" }
  | { readonly op: "skill-changed" }
  | { readonly op: "telemetry-changed" }
  | {
      readonly op: "telemetry-forget";
      readonly rotate?: boolean | undefined;
      readonly localOnly?: boolean | undefined;
      readonly endpoint?: string | undefined;
    }
  | {
      readonly op: "mesh-revoke";
      readonly member: string;
      readonly compromised: boolean;
      readonly yes: boolean;
      /** Return the plan and write nothing (design 6.1: the CLI shows it before anything is written). */
      readonly preview?: boolean | undefined;
      /** The subjects' hostIds the preview showed; a plan that names others since is refused. */
      readonly expect?: readonly string[] | undefined;
    }
  | { readonly op: "mesh-rename"; readonly member: string; readonly name: string }
  | {
      readonly op: "mesh-leave";
      readonly preview?: boolean | undefined;
      readonly expect?: readonly string[] | undefined;
    }
  | {
      readonly op: "mesh-pair";
      readonly auto: boolean;
      /** Optional shorter lifetime for an agent-native invite; the host caps it at its normal ten minutes. */
      readonly ttlMs?: number | undefined;
      /** A human-readable capability label carried with the pending offer. */
      readonly scope?: string | undefined;
      /** For `auto`: the host writes this link to a file it makes, and answers with the path alone. */
      readonly link?: LinkForm | undefined;
    }
  /** With `invite`, the request that came on that invite, or null; otherwise the first one, waited for. */
  | { readonly op: "mesh-pending"; readonly invite?: string | undefined }
  | {
      readonly op: "mesh-approve";
      readonly nonce: string;
      readonly approve: boolean;
      readonly code?: string | undefined;
      /** The invite the answer is about; a request that came on another one is left waiting. */
      readonly invite?: string | undefined;
    }
  | {
      readonly op: "mesh-join";
      readonly target: string;
      readonly fingerprint: string | undefined;
      readonly name: string | undefined;
      readonly relay: string | undefined;
      readonly yes: boolean;
      readonly ask?: boolean | undefined;
    };

const optionalString = (value: unknown): string | undefined => {
  if (value === undefined || typeof value === "string") return value;
  throw new Error("malformed control request");
};

const optionalStrings = (value: unknown): readonly string[] | undefined => {
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
  throw new Error("malformed control request");
};

function field<T>(value: unknown, check: (item: unknown) => item is T): T {
  if (check(value)) return value;
  throw new Error("malformed control request");
}

const isString = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

function linkForm(get: (key: string) => unknown): { readonly link?: LinkForm } {
  // The host alone names the file: a caller that names one is told, not served another.
  if (get("file") !== undefined) throw new Error("the host names an invite's file itself: leave the file out");
  const link = get("link");
  if (link === undefined) return {};
  if (!isRecord(link)) throw new Error("malformed control request");
  return { link: { relay: field(link["relay"], isString), webOrigin: optionalString(link["webOrigin"]) } };
}

export function parseRequest(line: string): ControlRequest {
  const value: unknown = JSON.parse(line);
  if (!isRecord(value)) throw new Error("unknown control request");
  const get = (key: string): unknown => value[key];
  const op = value["op"];
  switch (op) {
    case "pair":
      return {
        op,
        auto: get("auto") === true,
        ...(get("mcp") === undefined ? {} : { mcp: scopesOf(get("mcp")) }),
        ...linkForm(get),
      };
    case "pair-next":
    case "pair-offer":
    case "pair-state":
    case "audit-status":
    case "devices-list":
    case "devices-changed":
    case "mcp-state":
    case "mcp-changed":
    case "mcp-status":
    case "mesh-changed":
    case "mesh-status":
    case "relay-usage":
    case "skill-changed":
    case "telemetry-changed":
      return { op };
    case "mesh-pending":
      return { op, invite: optionalString(get("invite")) };
    case "pair-open":
      return { op, agent: get("agent") === true };
    case "device-revoke":
      return { op, id: field(get("id"), (candidate): candidate is string => isString(candidate) && candidate !== "") };
    case "mcp-set":
      return { op, enabled: field(get("enabled"), isBoolean) };
    case "telemetry-forget":
      return {
        op,
        ...(get("rotate") === undefined ? {} : { rotate: get("rotate") === true }),
        ...(get("localOnly") === undefined ? {} : { localOnly: get("localOnly") === true }),
        ...(get("endpoint") === undefined ? {} : { endpoint: optionalString(get("endpoint")) }),
      };
    case "mesh-leave":
      return {
        op,
        ...(get("preview") === undefined ? {} : { preview: get("preview") === true }),
        ...(get("expect") === undefined ? {} : { expect: optionalStrings(get("expect")) }),
      };
    case "mesh-revoke":
      return {
        op: "mesh-revoke",
        member: field(get("member"), isString),
        compromised: get("compromised") === true,
        yes: get("yes") === true,
        preview: get("preview") === true,
        expect: optionalStrings(get("expect")),
      };
    case "mesh-rename":
      return { op: "mesh-rename", member: field(get("member"), isString), name: field(get("name"), isString) };
    case "mesh-pair":
      return {
        op: "mesh-pair",
        auto: get("auto") === true,
        ...(get("ttlMs") === undefined
          ? {}
          : { ttlMs: field(get("ttlMs"), (v): v is number => Number.isSafeInteger(v)) }),
        ...(get("scope") === undefined ? {} : { scope: field(get("scope"), isString) }),
        ...linkForm(get),
      };
    case "mesh-approve":
      return {
        op: "mesh-approve",
        nonce: field(get("nonce"), isString),
        approve: field(get("approve"), isBoolean),
        code: optionalString(get("code")),
        invite: optionalString(get("invite")),
      };
    case "mesh-join":
      return {
        op: "mesh-join",
        target: field(get("target"), isString),
        fingerprint: optionalString(get("fingerprint")),
        name: optionalString(get("name")),
        relay: optionalString(get("relay")),
        yes: get("yes") === true,
        ask: get("ask") === true,
      };
    default:
      throw new Error("unknown control request");
  }
}
