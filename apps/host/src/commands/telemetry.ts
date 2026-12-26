import type { ClientForgetResult, HttpFetch, TelemetryEnv, TelemetryStatus } from "@doriface/telemetry";
import { parseArgs } from "node:util";
import { requestControl } from "../control.ts";
import { defaultStateDir, isRecord } from "../state/files.ts";
import { HostEvents } from "../telemetry/host-events.ts";
import { HostTelemetrySurface } from "../telemetry/host-telemetry.ts";

export const TELEMETRY_USAGE = `usage: doriface-host telemetry status [--json] [--state-dir <dir>]
       doriface-host telemetry enable [--analytics-only | --crash-only | --crash-id] [--json] [--state-dir <dir>]
       doriface-host telemetry disable [--json] [--state-dir <dir>]
       doriface-host telemetry forget [--rotate] [--local-only] [--endpoint <url>] [--json] [--state-dir <dir>]`;

export interface TelemetryCommandDeps {
  readonly env?: TelemetryEnv | undefined;
  readonly fetch?: HttpFetch | undefined;
  readonly featureEnabled?: boolean | undefined;
  readonly control?: typeof requestControl | undefined;
}

function crashIdText(status: TelemetryStatus, crashIdCommand: string): string {
  if (status.crashId === "agreed") return "allowed";
  if (status.crashId === "declined") return "off (declined)";
  return `off (not asked; run \`${crashIdCommand}\`)`;
}

function formatStatus(status: TelemetryStatus, crashIdCommand: string): string {
  const analytics = status.analyticsAllowed ? "active" : `off (${status.gateReason})`;
  const sentry = status.sentryAllowed ? "active" : "off";
  return [
    `telemetry analytics: ${analytics}`,
    `telemetry crash reporting: ${sentry}`,
    `telemetry crash id: ${crashIdText(status, crashIdCommand)}`,
    `consent: ${status.consent}`,
    `feature flag: ${status.featureEnabled ? "on" : "off"}`,
    `queued events: ${status.queuedCount}`,
    `local install_id: ${status.hasInstallId ? "present" : "none"}`,
    `endpoint: ${status.endpoint}`,
  ].join("\n");
}

function formatForget(result: ClientForgetResult): string {
  if (result.kind === "remote_failed") {
    return (
      `telemetry forget: purged ${result.purgedQueueCount} queued event(s), ` +
      `but collector request failed (${result.remoteOutcome.kind}); ` +
      "local install_id was kept so you can retry `doriface-host telemetry forget` or pass `--local-only`."
    );
  }
  const remote = result.remoteScheduled
    ? `collector erasure scheduled (deadline ${result.deadlineDays ?? 30} days)`
    : result.hadInstallId
      ? "local-only deletion"
      : "no local install_id to erase";
  return `telemetry forget: ${remote}; purged ${result.purgedQueueCount} queued event(s); local install_id ${result.localAction}.`;
}

function isForgetResult(value: unknown): value is ClientForgetResult {
  if (!isRecord(value)) return false;
  return value["kind"] === "forgotten" || value["kind"] === "remote_failed";
}

export async function telemetryCommand(
  args: readonly string[],
  out: (text: string) => void,
  deps: TelemetryCommandDeps = {},
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: {
      "state-dir": { type: "string" },
      endpoint: { type: "string" },
      json: { type: "boolean", default: false },
      rotate: { type: "boolean", default: false },
      "local-only": { type: "boolean", default: false },
      "analytics-only": { type: "boolean", default: false },
      "crash-only": { type: "boolean", default: false },
      "crash-id": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    out(`${TELEMETRY_USAGE}\n`);
    return 0;
  }
  const [action, ...extra] = positionals;
  if (extra.length > 0 || (action !== "status" && action !== "enable" && action !== "disable" && action !== "forget")) {
    throw new Error(`unknown telemetry command: ${positionals.join(" ")}`);
  }
  if (values["analytics-only"] && values["crash-only"]) {
    throw new Error("--analytics-only and --crash-only cannot be combined");
  }
  if (values["crash-id"] && action !== "enable") {
    throw new Error("--crash-id applies only to `doriface-host telemetry enable`");
  }
  if (values["crash-id"] && (values["analytics-only"] || values["crash-only"])) {
    throw new Error("--crash-id cannot be combined with --analytics-only or --crash-only");
  }

  const env = deps.env ?? process.env;
  const stateDir = values["state-dir"] ?? defaultStateDir(env);
  const crashIdCommand =
    `doriface-host telemetry enable --crash-id` + (stateDir === defaultStateDir(env) ? "" : ` --state-dir ${stateDir}`);
  const surface = new HostTelemetrySurface({
    stateDir,
    env,
    endpoint: values.endpoint,
    featureEnabled: deps.featureEnabled,
    fetch: deps.fetch,
  });
  const callControl = deps.control ?? requestControl;

  if (action === "status") {
    const status = surface.status();
    out(values.json ? `${JSON.stringify(status)}\n` : `${formatStatus(status, crashIdCommand)}\n`);
    return 0;
  }

  if (action === "enable") {
    if (values["crash-id"]) {
      if (!surface.status().sentryAllowed) {
        throw new Error(
          "crash reports are off: turn them on before allowing the crash id with `doriface-host telemetry enable --crash-only`",
        );
      }
      surface.setPreferences({ crashId: "agreed" });
      const status = surface.status();
      await callControl(stateDir, { op: "telemetry-changed" }).catch(() => undefined);
      out(values.json ? `${JSON.stringify(status)}\n` : `${formatStatus(status, crashIdCommand)}\n`);
      return 0;
    }
    const analyticsEnabled = !values["crash-only"];
    const crashReportingEnabled = !values["analytics-only"];
    surface.setPreferences({
      consent: "accepted",
      analyticsEnabled,
      crashReportingEnabled,
      // Turning crash reports on is a yes to the crash id; turning them off clears it.
      ...(crashReportingEnabled ? { crashId: "agreed" as const } : {}),
    });
    // The headless notice's consent path: queued here, and sent by the running host this change reaches (or its next
    // start). A declined or crash-only choice records nothing, which the consent gate also guarantees.
    if (analyticsEnabled) new HostEvents(surface).consentDecided(analyticsEnabled, crashReportingEnabled);
    const status = surface.status();
    await callControl(stateDir, { op: "telemetry-changed" }).catch(() => undefined);
    out(values.json ? `${JSON.stringify(status)}\n` : `${formatStatus(status, crashIdCommand)}\n`);
    return 0;
  }

  if (action === "disable") {
    const status = surface.setPreferences({
      consent: "declined",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });
    await callControl(stateDir, { op: "telemetry-changed" }).catch(() => undefined);
    out(values.json ? `${JSON.stringify(status)}\n` : `${formatStatus(status, crashIdCommand)}\n`);
    return 0;
  }

  const controlReply = await callControl(stateDir, {
    op: "telemetry-forget",
    rotate: values.rotate,
    localOnly: values["local-only"],
    ...(values.endpoint === undefined ? {} : { endpoint: values.endpoint }),
  }).catch(() => undefined);

  const result = isForgetResult(controlReply)
    ? controlReply
    : await surface.forget({
        rotate: values.rotate,
        localOnly: values["local-only"],
        endpoint: values.endpoint,
      });

  out(values.json ? `${JSON.stringify(result)}\n` : `${formatForget(result)}\n`);
  return result.kind === "forgotten" ? 0 : 1;
}
