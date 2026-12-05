import type { AttributeSpec, TelemetrySchemaArtifact } from "./schema.ts";

const UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const SEMVER_PATTERN =
  "^[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}(-(alpha|beta|rc|dfa)\\.[0-9]{1,6}|-(nightly|preview)\\.[0-9]{8}\\.[0-9]{1,6}|-[0-9]{1,6})?$";
const HEX64_PATTERN = "^[0-9a-f]{64}$";
const HEX32_PATTERN = "^[0-9a-f]{32}$";
const DAY_UTC_PATTERN = "^[0-9]{4}-[0-9]{2}-[0-9]{2}$";
const OS_VERSION_PATTERN = "^[0-9]{1,6}(\\.[0-9]{1,6}){1,3}$";

const UID_SPEC: AttributeSpec = { type: "string", pattern: UUID_PATTERN, required: true, posthog_name: "event_id" };
const TRAFFIC_SPEC: AttributeSpec = {
  type: "string",
  values: ["product", "internal", "test"],
  required: true,
  posthog_name: "traffic",
};
const TRANSPORT_SPEC: AttributeSpec = {
  type: "string",
  values: ["relay", "direct", "local"],
  required: true,
  posthog_name: "transport",
};
const CHANNEL_SPEC: AttributeSpec = {
  type: "string",
  values: ["stable", "beta", "nightly", "dev"],
  required: true,
  posthog_name: "channel",
};

/**
 * Default closed DoriTerm schema v1 aligned byte-for-byte with T1 (`packages/telemetry-schema/telemetry-schema.json`)
 * and `omo-telemetry`'s `doriterm` artifact pin (`omo` namespace, `omo.doriterm_*` events).
 */
export const DEFAULT_DORITERM_SCHEMA: TelemetrySchemaArtifact = {
  artifact_format: 1,
  product: "doriterm",
  schema_version: 1,
  resource: {
    "host.arch": {
      type: "string",
      values: ["amd64", "arm64", "x86", "arm32", "other"],
      required: true,
      posthog_name: "arch",
    },
    "omo.ci": { type: "boolean", required: true, posthog_name: "ci" },
    "omo.install.hash": { type: "string", pattern: HEX64_PATTERN, required: true, posthog_name: "install_hash" },
    "omo.schema.version": {
      type: "number",
      integer: true,
      min: 1,
      max: 1000,
      required: true,
      posthog_name: "schema_version",
    },
    "omo.surface": {
      type: "string",
      values: ["desktop", "web", "mobile", "host"],
      required: true,
      posthog_name: "surface",
    },
    "os.type": {
      type: "string",
      values: ["darwin", "linux", "windows", "ios", "android", "other"],
      required: true,
      posthog_name: "$os",
    },
    "os.version": { type: "string", pattern: OS_VERSION_PATTERN, required: false, posthog_name: "$os_version" },
    "service.instance.id": { type: "string", pattern: HEX32_PATTERN, required: true },
    "service.name": { type: "string", values: ["doriterm"], required: true, posthog_name: "product" },
    "service.version": { type: "string", pattern: SEMVER_PATTERN, required: true, posthog_name: "package_version" },
    "telemetry.sdk.language": { type: "string", values: ["nodejs", "webjs"], required: true },
    "telemetry.sdk.name": { type: "string", values: ["opentelemetry"], required: true },
    "telemetry.sdk.version": { type: "string", pattern: SEMVER_PATTERN, required: true },
  },
  scope: { name: ["doriterm"], version: SEMVER_PATTERN },
  events: {
    "omo.doriterm_app_started": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.channel": CHANNEL_SPEC,
      "omo.launch_kind": {
        type: "string",
        values: ["cold", "warm", "background"],
        required: true,
        posthog_name: "launch_kind",
      },
      "omo.paired_hosts_count": {
        type: "number",
        integer: true,
        min: 0,
        max: 1000,
        required: false,
        posthog_name: "paired_hosts_count",
      },
    },
    "omo.doriterm_consent_decided": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.analytics_enabled": { type: "boolean", required: true, posthog_name: "analytics_enabled" },
      "omo.consent_source": {
        type: "string",
        values: ["first_run_modal", "settings", "cli_banner", "env_opt_out"],
        required: true,
        posthog_name: "consent_source",
      },
      "omo.crash_reports_enabled": { type: "boolean", required: true, posthog_name: "crash_reports_enabled" },
    },
    "omo.doriterm_daily_active": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.day_utc": { type: "string", pattern: DAY_UTC_PATTERN, required: true, posthog_name: "day_utc" },
      "omo.mesh_member_count": {
        type: "number",
        integer: true,
        min: 0,
        max: 1000,
        required: false,
        posthog_name: "mesh_member_count",
      },
      "omo.paired_hosts_count": {
        type: "number",
        integer: true,
        min: 0,
        max: 1000,
        required: false,
        posthog_name: "paired_hosts_count",
      },
    },
    "omo.doriterm_feature_used": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.feature": {
        type: "string",
        values: [
          "terminal_open",
          "terminal_split",
          "browser_pane",
          "file_viewer",
          "command_palette",
          "approval_card",
          "dictation",
          "keys_bar",
          "theme_change",
          "skill_install",
          "mcp_connect",
          "push_enable",
        ],
        required: true,
        posthog_name: "feature",
      },
    },
    "omo.doriterm_host_started": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.launch_mode": {
        type: "string",
        values: ["bundled", "standalone", "service", "cli"],
        required: true,
        posthog_name: "launch_mode",
      },
      "omo.mesh_enabled": { type: "boolean", required: true, posthog_name: "mesh_enabled" },
      "omo.paired_devices_count": {
        type: "number",
        integer: true,
        min: 0,
        max: 1000,
        required: true,
        posthog_name: "paired_devices_count",
      },
    },
    "omo.doriterm_mesh_action": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.action": {
        type: "string",
        values: ["create", "join", "approve", "leave", "revoke"],
        required: true,
        posthog_name: "action",
      },
      "omo.member_count": {
        type: "number",
        integer: true,
        min: 1,
        max: 1000,
        required: false,
        posthog_name: "member_count",
      },
      "omo.outcome": {
        type: "string",
        values: ["success", "refused", "expired", "timeout", "network_error", "other"],
        required: true,
        posthog_name: "outcome",
      },
    },
    "omo.doriterm_pairing_attempted": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.duration_ms": {
        type: "number",
        integer: true,
        min: 0,
        max: 600_000,
        required: false,
        posthog_name: "duration_ms",
      },
      "omo.error_code": {
        type: "string",
        values: [
          "none",
          "4400",
          "4401",
          "4402",
          "4408",
          "4409",
          "4410",
          "4411",
          "timeout",
          "network",
          "cancelled",
          "other",
        ],
        required: true,
        posthog_name: "error_code",
      },
      "omo.outcome": {
        type: "string",
        values: ["success", "cancelled", "expired", "invalid_code", "refused", "timeout", "network_error", "other"],
        required: true,
        posthog_name: "outcome",
      },
      "omo.pairing_method": {
        type: "string",
        values: ["qr", "link", "code", "deep_link", "mesh_invite"],
        required: true,
        posthog_name: "pairing_method",
      },
    },
    "omo.doriterm_session_closed": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.close_category": {
        type: "string",
        values: [
          "normal",
          "client_closed",
          "host_offline",
          "uplink_replaced",
          "backpressure",
          "auth_refused",
          "timeout",
          "network_error",
          "other",
        ],
        required: true,
        posthog_name: "close_category",
      },
      "omo.duration_s": {
        type: "number",
        integer: true,
        min: 0,
        max: 8_640_000,
        required: false,
        posthog_name: "duration_s",
      },
      "omo.transport": TRANSPORT_SPEC,
    },
    "omo.doriterm_session_connected": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.is_reconnect": { type: "boolean", required: true, posthog_name: "is_reconnect" },
      "omo.latency_ms": {
        type: "number",
        integer: true,
        min: 0,
        max: 600_000,
        required: false,
        posthog_name: "latency_ms",
      },
      "omo.transport": TRANSPORT_SPEC,
    },
    "omo.doriterm_session_reconnected": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.attempt_count": {
        type: "number",
        integer: true,
        min: 1,
        max: 1000,
        required: true,
        posthog_name: "attempt_count",
      },
      "omo.outcome": {
        type: "string",
        values: ["success", "failed", "aborted"],
        required: true,
        posthog_name: "outcome",
      },
      "omo.recovery_ms": {
        type: "number",
        integer: true,
        min: 0,
        max: 600_000,
        required: false,
        posthog_name: "recovery_ms",
      },
      "omo.transport": TRANSPORT_SPEC,
    },
    "omo.doriterm_update_result": {
      "log.record.uid": UID_SPEC,
      "omo.traffic": TRAFFIC_SPEC,
      "omo.channel": CHANNEL_SPEC,
      "omo.outcome": {
        type: "string",
        values: ["available", "downloaded", "installed", "failed", "up_to_date"],
        required: true,
        posthog_name: "outcome",
      },
    },
  },
};
