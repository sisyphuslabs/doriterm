import { afterEach, describe, expect, test } from "bun:test";
import type { TelemetryAttributes, TrackResult } from "@doriface/telemetry";
import { DiskTelemetryQueue } from "@doriface/telemetry/node";
import { JoinRefused } from "@doriface/mesh/join";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalOnlyError } from "../mesh/local-only.ts";
import { SelfUpdateError, type UpdateOutcome } from "../self-update/self-update.ts";
import { HostEvents, recordMeshAction, recordUpdate } from "./host-events.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";
import { freshUsage, summaryOf, USAGE_COUNTS } from "./usage-counts.ts";

const USAGE = summaryOf(freshUsage("2026-12-09", 2));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A host surface with the feature on: `accepted` gives it the consent the CLI or the app records. */
function surface(accepted: boolean) {
  const stateDir = mkdtempSync(join(tmpdir(), "dh-events-"));
  dirs.push(stateDir);
  const telemetry = new HostTelemetrySurface({ stateDir, env: {}, featureEnabled: true });
  if (accepted) telemetry.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false });
  const queued = (): readonly { readonly eventName: string; readonly attributes: TelemetryAttributes }[] =>
    new DiskTelemetryQueue(stateDir).peekBatch(100);
  return { telemetry, queued };
}

/** A sink that records each event and answers queued. */
function recorder() {
  const events: { readonly name: string; readonly attributes: TelemetryAttributes }[] = [];
  const sink = {
    track: (name: string, attributes: TelemetryAttributes = {}): TrackResult => {
      events.push({ name, attributes });
      return { kind: "queued", id: String(events.length) };
    },
  };
  return { sink, events };
}

describe("the host's product events", () => {
  test("every event the host builds passes the v3 schema, and each queued one asks for a flush", () => {
    const { telemetry, queued } = surface(true);
    let flushes = 0;
    const events = new HostEvents(telemetry, () => void flushes++);
    const results = [
      events.hostStarted({ launchMode: "service", meshEnabled: true, pairedDevices: 3 }),
      events.hostStarted({ launchMode: "service", meshEnabled: true, pairedDevices: 3, servicePersistent: false }),
      events.dailyActive("2026-12-09", 4),
      events.dailyActive("2026-12-10", undefined),
      events.updateResult("beta", "installed"),
      events.updateResult("stable", "held"),
      events.updateResult("stable", "failed", "verify"),
      events.pairingAttempted("link", undefined),
      events.pairingAttempted("code", { code: 4400 }),
      events.meshAction("join", "success", 2),
      events.meshAction("leave", "success", 0),
      events.consentDecided(true, false),
      events.agentAccessChanged(true, "cli"),
      events.agentAccessChanged(false, "settings"),
      events.hostUsageDay(USAGE),
    ];
    expect(results.map((result) => result.kind)).toEqual(Array(15).fill("queued"));
    expect(flushes).toBe(15);
    expect(queued().map((record) => record.eventName)).toEqual([
      "omo.doriterm_host_started",
      "omo.doriterm_host_started",
      "omo.doriterm_daily_active",
      "omo.doriterm_daily_active",
      "omo.doriterm_update_result",
      "omo.doriterm_update_result",
      "omo.doriterm_update_result",
      "omo.doriterm_pairing_attempted",
      "omo.doriterm_pairing_attempted",
      "omo.doriterm_mesh_action",
      "omo.doriterm_mesh_action",
      "omo.doriterm_consent_decided",
      "omo.doriterm_agent_access_changed",
      "omo.doriterm_agent_access_changed",
      "omo.doriterm_host_usage_day",
    ]);
  });

  test("a usage day sends every count, each inside its schema bound: 1440 minutes, 100,000 calls and runs, else 1000", () => {
    const { sink, events } = recorder();
    const counts = Object.fromEntries(USAGE_COUNTS.map((name) => [name, 250_000]));
    new HostEvents(sink).hostUsageDay({
      day: "2026-12-09",
      uptimeMinutes: 2000,
      agentTerminalsMax: 5000,
      devicesConnected: 2,
      counts: { ...USAGE.counts, ...counts },
    });
    expect(events[0]?.attributes).toEqual({
      "omo.day_utc": "2026-12-09",
      "omo.uptime_minutes": 1440,
      "omo.agent_terminals_max": 1000,
      "omo.devices_connected_count": 2,
      "omo.terminals_started_count": 1000,
      "omo.notices_sent_count": 1000,
      "omo.notices_failed_count": 1000,
      "omo.agent_tool_sessions_count": 1000,
      "omo.agent_tool_calls_count": 100_000,
      "omo.mesh_runs_count": 100_000,
      "omo.uplink_reconnects_count": 1000,
      "omo.sleep_gaps_count": 1000,
    });
  });

  test("the MCP switch turned on grants act; turned off it names no scope", () => {
    const { sink, events } = recorder();
    const host = new HostEvents(sink);
    host.agentAccessChanged(true, "cli");
    host.agentAccessChanged(false, "settings");
    expect(events.map((event) => event.attributes)).toEqual([
      { "omo.enabled": true, "omo.origin": "cli", "omo.scope": "act" },
      { "omo.enabled": false, "omo.origin": "settings" },
    ]);
  });

  test("before consent nothing is queued, built or kept, and no flush is asked for", () => {
    const { telemetry, queued } = surface(false);
    let flushes = 0;
    const events = new HostEvents(telemetry, () => void flushes++);
    expect(events.hostStarted({ launchMode: "cli", meshEnabled: false, pairedDevices: 0 })).toEqual({
      kind: "dropped",
      reason: "consent_unset",
    });
    expect(events.consentDecided(true, true).kind).toBe("dropped");
    expect(queued()).toEqual([]);
    expect(flushes).toBe(0);
    expect(telemetry.hasInstallId()).toBe(false);
  });

  test("counts stay inside the schema's bounds, and a mesh of no members leaves its count out", () => {
    const { sink, events } = recorder();
    const host = new HostEvents(sink);
    host.hostStarted({ launchMode: "bundled", meshEnabled: false, pairedDevices: 5000 });
    host.meshAction("revoke", "success", 0);
    host.meshAction("approve", "success", 1001);
    host.dailyActive("2026-12-09", 0);
    expect(events.map((event) => event.attributes)).toEqual([
      { "omo.launch_mode": "bundled", "omo.mesh_enabled": false, "omo.paired_devices_count": 1000 },
      { "omo.action": "revoke", "omo.outcome": "success" },
      { "omo.action": "approve", "omo.outcome": "success", "omo.member_count": 1000 },
      { "omo.day_utc": "2026-12-09", "omo.mesh_member_count": 0 },
    ]);
  });

  test("a pairing's close code becomes a closed outcome and error code, never its reason", () => {
    const { sink, events } = recorder();
    const host = new HostEvents(sink);
    const cases = [undefined, { code: 4400 }, { code: 4401 }, { code: 4408 }, { code: 4429 }, { code: 1011 }];
    for (const refusal of cases) host.pairingAttempted("code", refusal);
    host.pairingAttempted("link", { code: undefined });
    expect(events.map(({ attributes }) => [attributes["omo.outcome"], attributes["omo.error_code"]])).toEqual([
      ["success", "none"],
      ["invalid_code", "4400"],
      ["refused", "4401"],
      ["timeout", "4408"],
      ["refused", "other"],
      ["other", "other"],
      ["other", "other"],
    ]);
    expect(events.at(-1)?.attributes["omo.pairing_method"]).toBe("link");
  });
});

describe("recording an action's outcome around it", () => {
  test("a mesh action records success with the mesh's size, or the kind of refusal, and passes its result on", async () => {
    const { sink, events } = recorder();
    const host = new HostEvents(sink);
    expect(
      await recordMeshAction(
        host,
        "join",
        async () => "joined",
        () => 3,
      ),
    ).toBe("joined");
    const refusals = [new JoinRefused("the invite was used"), new LocalOnlyError(), new Error("socket hang up")];
    const failing = (refusal: Error): Promise<unknown> =>
      recordMeshAction(
        host,
        "join",
        () => Promise.reject(refusal),
        () => 3,
      ).catch((caught: unknown) => caught);
    expect(await Promise.all(refusals.map(failing))).toEqual(refusals);
    expect(events.map(({ attributes }) => [attributes["omo.outcome"], attributes["omo.member_count"]])).toEqual([
      ["success", 3],
      ["refused", undefined],
      ["refused", undefined],
      ["other", undefined],
    ]);
    expect(
      await recordMeshAction(
        undefined,
        "join",
        async () => 1,
        () => 1,
      ),
    ).toBe(1);
  });

  test("a self-update check records its v3 outcome; a thrown check is failed, at the phase a self-update names", async () => {
    const { sink, events } = recorder();
    const host = new HostEvents(sink);
    const outcomes: UpdateOutcome[] = [
      { kind: "current", version: "0.1.47" },
      { kind: "updated", version: "0.1.48" },
      { kind: "below-minimum", version: "0.1.48", minimum: "0.1.47" },
      { kind: "held", version: "0.1.48", rollout: 10 },
    ];
    const checked = (outcome: UpdateOutcome): Promise<UpdateOutcome> =>
      recordUpdate(host, "stable", async () => outcome);
    expect(await Promise.all(outcomes.map(checked))).toEqual(outcomes);
    const failure = new Error("manifest: 503");
    expect(await recordUpdate(host, "beta", () => Promise.reject(failure)).catch((error: unknown) => error)).toBe(
      failure,
    );
    const unsigned = new SelfUpdateError("signature", "the manifest's signature is not one this host trusts");
    expect(await recordUpdate(host, "beta", () => Promise.reject(unsigned)).catch((error: unknown) => error)).toBe(
      unsigned,
    );
    expect(events.map(({ attributes }) => Object.values(attributes).join(" "))).toEqual([
      "stable up_to_date",
      "stable installed",
      "stable below_minimum",
      "stable held",
      "beta failed",
      "beta failed signature",
    ]);
  });
});
