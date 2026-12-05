import type { TelemetryAttributes, TelemetryPrimitive } from "./types.ts";
export { DEFAULT_DORITERM_SCHEMA } from "./default-schema.ts";

export interface AttributeSpec {
  readonly type: "string" | "number" | "boolean";
  readonly required: boolean;
  readonly values?: readonly string[] | undefined;
  readonly pattern?: string | undefined;
  readonly integer?: boolean | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly posthog_name?: string | undefined;
}

export type AttributeMap = Readonly<Record<string, AttributeSpec>>;

export interface TelemetrySchemaArtifact {
  readonly artifact_format: 1;
  readonly product: string;
  readonly schema_version: number;
  readonly resource: AttributeMap;
  readonly scope: {
    readonly name: readonly string[];
    readonly version: string;
  };
  readonly events: Readonly<Record<string, AttributeMap>>;
}

export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export const RELAY_DAILY_COUNTS_EVENT = "relay_daily_counts";
export const RELAY_DISTINCT_ID = "doriterm-relay";

const FORBIDDEN_TOKENS = new Set([
  "email",
  "ip",
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "prompt",
  "pty",
  "stdout",
  "stderr",
  "stdin",
  "command",
  "argv",
  "cwd",
  "home",
  "hostname",
  "username",
  "user",
  "room",
  "env",
  "vault",
  "private",
  "path",
  "file",
  "filename",
  "url",
  "query",
  "header",
  "headers",
  "body",
  "payload",
  "transcript",
  "message",
  "text",
  "content",
  "stack",
  "stacktrace",
]);

const FORBIDDEN_EXACT = new Set([
  "pair_code",
  "room_id",
  "host_id",
  "host_name",
  "distinct_id",
  "ip_address",
  "home_path",
  "pty_output",
  "terminal_output",
]);

/** Rejects `$`-prefixed wire keys and PII/terminal-content/credential field names. */
export function isForbiddenKey(key: string): boolean {
  if (key.startsWith("$") || key.length === 0 || key.length > 128) return true;
  const normalized = key
    .replace(/[A-Z]/gu, (letter) => letter.toLowerCase())
    .replace(/^[$_@.-]+/u, "")
    .replace(/[._-]+$/u, "");
  if (FORBIDDEN_EXACT.has(normalized.replace(/[.-]+/gu, "_"))) return true;
  const tokens = normalized.split(/[._-]+/u).filter((t) => t.length > 0);
  return tokens.some((token) => FORBIDDEN_TOKENS.has(token));
}

function checkAttribute(key: string, spec: AttributeSpec, value: TelemetryPrimitive): string | undefined {
  switch (spec.type) {
    case "boolean":
      return typeof value === "boolean" ? undefined : `${key}: expected boolean`;
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return `${key}: expected finite number`;
      if (spec.integer === true && !Number.isInteger(value)) return `${key}: expected integer`;
      if (spec.min !== undefined && value < spec.min) return `${key}: below min ${spec.min}`;
      if (spec.max !== undefined && value > spec.max) return `${key}: above max ${spec.max}`;
      return undefined;
    }
    case "string": {
      if (typeof value !== "string") return `${key}: expected string`;
      if (spec.values !== undefined) {
        return spec.values.includes(value) ? undefined : `${key}: value not in allowlist`;
      }
      if (spec.pattern !== undefined) {
        return new RegExp(spec.pattern, "u").test(value) ? undefined : `${key}: value fails pattern`;
      }
      return `${key}: unclosed string spec`;
    }
  }
}

function validateMap(specs: AttributeMap, attributes: TelemetryAttributes, where: string): ValidationResult {
  for (const [key, value] of Object.entries(attributes)) {
    if (isForbiddenKey(key)) return { ok: false, error: `${where}: forbidden key ${key}` };
    const spec = specs[key];
    if (spec === undefined) return { ok: false, error: `${where}: unknown attribute ${key}` };
    const violation = checkAttribute(key, spec, value);
    if (violation !== undefined) return { ok: false, error: `${where}: ${violation}` };
  }
  for (const [key, spec] of Object.entries(specs)) {
    if (spec.required && attributes[key] === undefined) {
      return { ok: false, error: `${where}: missing required attribute ${key}` };
    }
  }
  return { ok: true };
}

export function validateResource(schema: TelemetrySchemaArtifact, resource: TelemetryAttributes): ValidationResult {
  return validateMap(schema.resource, resource, "resource");
}

export function validateEvent(
  schema: TelemetrySchemaArtifact,
  eventName: string,
  attributes: TelemetryAttributes,
): ValidationResult {
  const spec = schema.events[eventName];
  if (spec === undefined) return { ok: false, error: `unknown event ${eventName}` };
  return validateMap(spec, attributes, eventName);
}
