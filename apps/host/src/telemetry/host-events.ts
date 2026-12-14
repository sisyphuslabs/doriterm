import type { TelemetryAttributes, TrackResult } from "@doriface/telemetry";
import { viewOf } from "@doriface/mesh";
import { JoinRefused } from "@doriface/mesh/join";
import { LocalOnlyError } from "../mesh/local-only.ts";
import { SelfUpdateError, type UpdateChannel, type UpdateOutcome } from "../self-update/self-update.ts";
import type { MeshStore } from "../state/mesh.ts";
import type { HostTelemetrySurface } from "./host-telemetry.ts";
import { type HostUsageSummary, NO_USAGE, USAGE_COUNTS, type UsageCount, type UsageRecorder } from "./usage-counts.ts";

/** How this host was started (schema v2 `omo.launch_mode`). */
export type LaunchMode = "bundled" | "standalone" | "service" | "cli";
/** Where an update check or download ended (schema v3 `omo.outcome` of `update_result`). */
export type UpdateResultOutcome =
  | "available"
  | "downloaded"
  | "installed"
  | "failed"
  | "up_to_date"
  | "held"
  | "below_minimum";
/** The step a failed update stopped at (schema v3 `omo.failure_stage`): a self-update's own phase names one. */
export type UpdateFailureStage = SelfUpdateError["phase"];
export type MeshActionName = "create" | "join" | "approve" | "leave" | "revoke";
/** The `mesh_action` outcomes the host can tell apart without reading an error's words. */
export type MeshActionOutcome = "success" | "refused" | "other";
/** A device pairing the host serves: a link (or the QR code that carries it), or a typed code over the relay. */
export type PairingMethod = "link" | "code";
/** Where outside-agent access (the MCP switch) was flipped: `doriface-host mcp on|off`, or the app's Settings. */
export type AgentAccessOrigin = "cli" | "settings";

export interface HostStartFacts {
  readonly launchMode: LaunchMode;
  readonly meshEnabled: boolean;
  readonly pairedDevices: number;
  /** Whether its service survives logout and reboot; undefined where there is no service to ask about. */
  readonly servicePersistent?: boolean | undefined;
}

/** A pairing the host refused or that failed; `code` is the close code that went out, when one did. */
export interface PairingRefusal {
  readonly code: number | undefined;
}

const MAX_COUNT = 1000;
const MINUTES_A_DAY = 1440;
/** The daily totals the schema bounds higher than a count's 1000. */
const DAILY_TOTAL_MAX: Partial<Record<UsageCount, number>> = { agent_tool_calls: 100_000, mesh_runs: 100_000 };
const PAIRING_ERROR_CODES: ReadonlySet<string> = new Set(["4400", "4401", "4402", "4408", "4409", "4410", "4411"]);

/** A count inside the schema's bounds; undefined (left out) below `min`, which an optional count may be. */
const bounded = (value: number | undefined, min: number, max = MAX_COUNT): number | undefined =>
  value === undefined || value < min ? undefined : Math.min(max, Math.trunc(value));

function pairingOutcome(refusal: PairingRefusal | undefined): string {
  if (refusal === undefined) return "success";
  switch (refusal.code) {
    case 4400:
      return "invalid_code";
    case 4408:
      return "timeout";
    case 4401:
    case 4429:
      return "refused";
    default:
      return "other";
  }
}

function pairingErrorCode(refusal: PairingRefusal | undefined): string {
  if (refusal === undefined) return "none";
  const code = String(refusal.code);
  return PAIRING_ERROR_CODES.has(code) ? code : "other";
}

/** How a mesh action that threw ended: a refusal the mesh or a local-only host gave, or something else. */
export const meshOutcomeOf = (error: unknown): MeshActionOutcome =>
  error instanceof JoinRefused || error instanceof LocalOnlyError ? "refused" : "other";

/** How many members this host's mesh has now; undefined while it is in none. */
export function meshMemberCount(store: Pick<MeshStore, "read">): number | undefined {
  const file = store.read();
  return file === undefined ? undefined : viewOf(file.records).members.size;
}

/**
 * The host's product events, each built only from the v3 schema's closed values, bounded counts and booleans: no name,
 * path, address, code or error text reaches an attribute. `queued` runs after each event the consent gate let through;
 * `usage` is where the host's parts count toward the day's `host_usage_day`.
 */
export class HostEvents {
  readonly #sink: Pick<HostTelemetrySurface, "track">;
  readonly #queued: () => void;
  readonly usage: UsageRecorder;

  constructor(
    sink: Pick<HostTelemetrySurface, "track">,
    queued: () => void = () => undefined,
    usage: UsageRecorder = NO_USAGE,
  ) {
    this.#sink = sink;
    this.#queued = queued;
    this.usage = usage;
  }

  hostStarted(facts: HostStartFacts): TrackResult {
    return this.#track("omo.doriterm_host_started", {
      "omo.launch_mode": facts.launchMode,
      "omo.mesh_enabled": facts.meshEnabled,
      "omo.paired_devices_count": bounded(facts.pairedDevices, 0) ?? 0,
      ...(facts.servicePersistent === undefined ? {} : { "omo.service_persistent": facts.servicePersistent }),
    });
  }

  dailyActive(dayUtc: string, meshMembers: number | undefined): TrackResult {
    const members = bounded(meshMembers, 0);
    return this.#track("omo.doriterm_daily_active", {
      "omo.day_utc": dayUtc,
      ...(members === undefined ? {} : { "omo.mesh_member_count": members }),
    });
  }

  hostUsageDay(usage: HostUsageSummary): TrackResult {
    const counts = USAGE_COUNTS.map((name) => [
      `omo.${name}_count`,
      bounded(usage.counts[name], 0, DAILY_TOTAL_MAX[name]) ?? 0,
    ]);
    return this.#track("omo.doriterm_host_usage_day", {
      "omo.day_utc": usage.day,
      "omo.uptime_minutes": bounded(usage.uptimeMinutes, 0, MINUTES_A_DAY) ?? 0,
      "omo.agent_terminals_max": bounded(usage.agentTerminalsMax, 0) ?? 0,
      "omo.devices_connected_count": bounded(usage.devicesConnected, 0) ?? 0,
      ...Object.fromEntries(counts),
    });
  }

  updateResult(channel: UpdateChannel, outcome: UpdateResultOutcome, stage?: UpdateFailureStage): TrackResult {
    return this.#track("omo.doriterm_update_result", {
      "omo.channel": channel,
      "omo.outcome": outcome,
      ...(stage === undefined ? {} : { "omo.failure_stage": stage }),
    });
  }

  pairingAttempted(method: PairingMethod, refusal: PairingRefusal | undefined): TrackResult {
    return this.#track("omo.doriterm_pairing_attempted", {
      "omo.pairing_method": method,
      "omo.outcome": pairingOutcome(refusal),
      "omo.error_code": pairingErrorCode(refusal),
    });
  }

  meshAction(action: MeshActionName, outcome: MeshActionOutcome, memberCount?: number): TrackResult {
    const members = bounded(memberCount, 1);
    return this.#track("omo.doriterm_mesh_action", {
      "omo.action": action,
      "omo.outcome": outcome,
      ...(members === undefined ? {} : { "omo.member_count": members }),
    });
  }

  /**
   * The MCP switch turned on or off. On grants a paired device's MCP session every scope this host serves, so its scope
   * is `act` (which includes `read`); off grants none and names no scope.
   */
  agentAccessChanged(enabled: boolean, origin: AgentAccessOrigin): TrackResult {
    return this.#track("omo.doriterm_agent_access_changed", {
      "omo.enabled": enabled,
      "omo.origin": origin,
      ...(enabled ? { "omo.scope": "act" } : {}),
    });
  }

  /** `telemetry enable` from the headless notice: the one consent source a host records itself. */
  consentDecided(analytics: boolean, crashReports: boolean): TrackResult {
    return this.#track("omo.doriterm_consent_decided", {
      "omo.consent_source": "cli_banner",
      "omo.analytics_enabled": analytics,
      "omo.crash_reports_enabled": crashReports,
    });
  }

  #track(eventName: string, attributes: TelemetryAttributes): TrackResult {
    const result = this.#sink.track(eventName, attributes);
    if (result.kind === "queued") this.#queued();
    return result;
  }
}

/**
 * Runs a mesh action and records how it ended: success with the mesh's size after it, or the kind of refusal. The
 * action's own result or error passes through unchanged.
 */
export async function recordMeshAction<T>(
  events: HostEvents | undefined,
  action: MeshActionName,
  run: () => Promise<T>,
  members: () => number | undefined,
): Promise<T> {
  let result: T;
  try {
    result = await run();
  } catch (error) {
    events?.meshAction(action, meshOutcomeOf(error));
    throw error;
  }
  events?.meshAction(action, "success", members());
  return result;
}

/** A self-update check's v3 outcome: a release the rollout holds back is `held`, one this host is too old for `below_minimum`. */
export function updateResultOf(outcome: UpdateOutcome): UpdateResultOutcome {
  switch (outcome.kind) {
    case "current":
      return "up_to_date";
    case "updated":
      return "installed";
    case "below-minimum":
      return "below_minimum";
    case "held":
      return "held";
  }
}

/**
 * Runs one self-update check and records how it ended; a check that throws is `failed`, at the phase a self-update error
 * names (any other error names none), and still throws.
 */
export async function recordUpdate(
  events: HostEvents | undefined,
  channel: UpdateChannel,
  check: () => Promise<UpdateOutcome>,
): Promise<UpdateOutcome> {
  let outcome: UpdateOutcome;
  try {
    outcome = await check();
  } catch (error) {
    events?.updateResult(channel, "failed", error instanceof SelfUpdateError ? error.phase : undefined);
    throw error;
  }
  events?.updateResult(channel, updateResultOf(outcome));
  return outcome;
}
