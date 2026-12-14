import schemaJson from "../telemetry-schema.json" with { type: "json" };

export type AttributeType = "boolean" | "number" | "string";

export interface AttributeSpec {
  readonly type: AttributeType;
  readonly required: boolean;
  readonly values?: readonly string[];
  readonly pattern?: string;
  readonly integer?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly posthog_name?: string;
}

export type AttributeMap = Readonly<Record<string, AttributeSpec>>;

export interface ValueTableRow {
  readonly id: string;
  readonly wire: string;
}

export interface ValueTable {
  readonly source?: string;
  readonly source_key?: string;
  readonly note?: string;
  readonly rows: readonly ValueTableRow[];
}

export interface TelemetrySchemaArtifact {
  readonly artifact_format: 1;
  readonly product: "doriterm";
  readonly schema_version: number;
  readonly proto_tag: string;
  readonly identity: "install";
  readonly relay: boolean;
  readonly semconv_map_sha256: string;
  readonly resource: AttributeMap;
  readonly scope: {
    readonly name: readonly string[];
    readonly version: string;
  };
  readonly events: Readonly<Record<string, AttributeMap>>;
  readonly spans: Readonly<Record<string, AttributeMap>>;
  readonly values: Readonly<Record<string, ValueTable>>;
  readonly sha256: string;
}

export const TELEMETRY_SCHEMA: TelemetrySchemaArtifact = schemaJson as TelemetrySchemaArtifact;

export const DORITERM_PRODUCT = TELEMETRY_SCHEMA.product;
export const DORITERM_SCHEMA_VERSION = TELEMETRY_SCHEMA.schema_version;

export const DORITERM_SURFACES = ["desktop", "web", "mobile", "host"] as const;
export type DoritermSurface = (typeof DORITERM_SURFACES)[number];

export const DORITERM_TRAFFIC_CLASSES = ["product", "internal", "test"] as const;
export type DoritermTrafficClass = (typeof DORITERM_TRAFFIC_CLASSES)[number];

export const DORITERM_EVENTS = [
  "omo.doriterm_agent_access_changed",
  "omo.doriterm_app_started",
  "omo.doriterm_attention_answered",
  "omo.doriterm_connect_failed",
  "omo.doriterm_consent_decided",
  "omo.doriterm_daily_active",
  "omo.doriterm_feature_used",
  "omo.doriterm_host_start_result",
  "omo.doriterm_host_started",
  "omo.doriterm_host_usage_day",
  "omo.doriterm_mesh_action",
  "omo.doriterm_notification_step",
  "omo.doriterm_onboarding_step",
  "omo.doriterm_pairing_attempted",
  "omo.doriterm_scan_result",
  "omo.doriterm_session_closed",
  "omo.doriterm_session_connected",
  "omo.doriterm_session_reconnected",
  "omo.doriterm_update_result",
  "omo.doriterm_usage_day",
] as const;
export type DoritermEventName = (typeof DORITERM_EVENTS)[number];

/** Relay daily anonymous HLL aggregate event (never emitted by clients). */
export const RELAY_DAILY_COUNTS_EVENT = "relay_daily_counts";
/** Fixed PostHog distinct_id used exclusively by the relay daily HLL aggregate. */
export const RELAY_DISTINCT_ID = "doriterm-relay";

export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] };

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const delta = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (delta !== 0) return delta;
  }
  return a.length - b.length;
}

/** Canonical JSON matching omo-telemetry's schema-registry (code-point sorted keys, no whitespace). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .toSorted(([left], [right]) => compareCodePoints(left, right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 hex digest of the canonical artifact body excluding the `sha256` field itself. */
export async function artifactSha256(artifact: object): Promise<string> {
  const body = Object.fromEntries(Object.entries(artifact).filter(([k]) => k !== "sha256"));
  const bytes = new TextEncoder().encode(canonicalJson(body));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validateAttributeMap(
  owner: string,
  allowlist: AttributeMap,
  attributes: Readonly<Record<string, unknown>>,
): ValidationResult {
  const errors: string[] = [];
  for (const [key, spec] of Object.entries(allowlist)) {
    if (spec.required && attributes[key] === undefined) {
      errors.push(`${owner}: missing required attribute ${key}`);
    }
  }
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    const spec = allowlist[key];
    if (spec === undefined) {
      errors.push(`${owner}: unknown attribute ${key}`);
      continue;
    }
    if (spec.type === "boolean") {
      if (typeof value !== "boolean") errors.push(`${owner}.${key}: expected boolean`);
      continue;
    }
    if (spec.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${owner}.${key}: expected finite number`);
        continue;
      }
      if (spec.integer === true && !Number.isInteger(value)) {
        errors.push(`${owner}.${key}: expected integer`);
      }
      if (spec.min !== undefined && value < spec.min) {
        errors.push(`${owner}.${key}: below min ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        errors.push(`${owner}.${key}: above max ${spec.max}`);
      }
      continue;
    }
    if (typeof value !== "string") {
      errors.push(`${owner}.${key}: expected string`);
      continue;
    }
    if (spec.values !== undefined) {
      if (!spec.values.includes(value)) {
        errors.push(`${owner}.${key}: value outside closed enum`);
      }
    } else if (spec.pattern !== undefined) {
      if (!new RegExp(spec.pattern, "u").test(value)) {
        errors.push(`${owner}.${key}: value fails pattern`);
      }
    } else {
      errors.push(`${owner}.${key}: unclosed string spec`);
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function validateResource(attributes: Readonly<Record<string, unknown>>): ValidationResult {
  return validateAttributeMap("resource", TELEMETRY_SCHEMA.resource, attributes);
}

export function validateEvent(eventName: string, attributes: Readonly<Record<string, unknown>>): ValidationResult {
  const allowlist = TELEMETRY_SCHEMA.events[eventName];
  if (allowlist === undefined) {
    return { ok: false, errors: [`unknown event ${eventName}`] };
  }
  return validateAttributeMap(eventName, allowlist, attributes);
}

/**
 * Verifies that the client OTLP schema stays strictly disjoint from the reference relay's daily
 * anonymous HLL aggregate (`relay_daily_counts` / distinct_id `"doriterm-relay"`).
 */
export function assertDisjointFromRelay(schema: TelemetrySchemaArtifact = TELEMETRY_SCHEMA): void {
  const hashPatternRaw = schema.resource["omo.install.hash"]?.pattern;
  if (hashPatternRaw === undefined) {
    throw new Error("schema is missing resource omo.install.hash pattern");
  }
  if (new RegExp(hashPatternRaw, "u").test(RELAY_DISTINCT_ID)) {
    throw new Error(`omo.install.hash pattern must not match relay distinct_id ${RELAY_DISTINCT_ID}`);
  }
  for (const wireName of Object.keys(schema.events)) {
    if (!wireName.startsWith("omo.doriterm_")) {
      throw new Error(`client event ${wireName} must use the omo.doriterm_* namespace`);
    }
    const bare = wireName.slice("omo.".length);
    if (bare === RELAY_DAILY_COUNTS_EVENT || bare.startsWith("relay_")) {
      throw new Error(`client event ${wireName} collides with relay aggregate namespace`);
    }
  }
}
