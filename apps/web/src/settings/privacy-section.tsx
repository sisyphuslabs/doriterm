import { Button, Dialog, Notice, SettingRow, Switch, useToastManager } from "@doriface/ui";
import { useState } from "react";
import { openPolicyLink } from "../desktop/telemetry-bridge.ts";
import type { HostSyncStatus, TelemetryForgetAnswer } from "../telemetry/consent.ts";
import { ENV_DISABLED_REASON, TELEMETRY_LINKS } from "../telemetry/feature-flag.ts";
import { forgetTelemetryData, telemetryConsentStore, useTelemetryConsent } from "../telemetry/runtime.ts";
import { SectionHeader, SettingsCard } from "./settings-layout.tsx";

function hostSyncText(status: HostSyncStatus): string {
  switch (status.state) {
    case "synced":
      return "Synced to this computer's bundled doriface-host.";
    case "idle":
      return "Applies automatically when this computer's bundled doriface-host starts.";
    case "unavailable":
      return `Could not reach the running host (${status.reason}); applies on next host start.`;
  }
}

function forgetSummary({ result, hostForgotten }: TelemetryForgetAnswer): string {
  const host = hostForgotten ? " Bundled host data was cleared too." : "";
  if (result.kind === "remote_failed") {
    return `The unsent local queue was cleared, but the erasure request did not reach the collector, so the install ID was kept to retry. Try again later.${host}`;
  }
  if (result.remoteScheduled) {
    return `Erasure requested (completes within ${String(result.deadlineDays ?? 30)} days), local queue cleared, and install ID deleted.${host}`;
  }
  return `Local telemetry queue cleared. No collector records existed for this device.${host}`;
}

const reportError = (error: unknown): void => console.error(`telemetry consent: ${String(error)}`);

/**
 * Settings > Privacy: independent switches for usage analytics (OTLP) and crash reporting (Sentry), one-click Turn off
 * all, local queue deletion on opt-out, collector `/v1/forget` erasure, and Desktop -> bundled Host sync (#3471).
 */
export function PrivacySection() {
  const { status, hostSync, usageOn: usageChecked, crashOn: crashChecked } = useTelemetryConsent();
  const { featureEnabled, envDisabled, sentryEnvDisabled } = status;
  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [lastForget, setLastForget] = useState<string | null>(null);
  const toast = useToastManager();

  const allOff = !usageChecked && !crashChecked;

  const runForget = async (): Promise<void> => {
    setForgetting(true);
    try {
      const outcome = await forgetTelemetryData();
      const summary = forgetSummary(outcome);
      setLastForget(summary);
      setConfirmForget(false);
      toast.add({
        title: outcome.result.kind === "remote_failed" ? "Local data cleared" : "Telemetry data deleted",
        description: summary,
      });
    } finally {
      setForgetting(false);
    }
  };

  return (
    <>
      <p className="max-w-measure px-(--settings-caption-inset) text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
        Terminal output, commands, file paths, keys, and secrets are end-to-end encrypted and never collected. Changes
        take effect immediately.
      </p>
      {featureEnabled ? null : (
        <Notice tone="info" title="Collection is paused in this build">
          Telemetry and crash reporting are turned off by default in this build and send nothing over the network. Your
          preferences below are saved and will be honored if enabled.
        </Notice>
      )}
      <section className="flex flex-col">
        <SectionHeader title="Diagnostics & analytics" />
        <SettingsCard>
          {envDisabled ? (
            <SettingRow
              inline
              title="Usage analytics"
              description="Anonymous app launch, pairing, session, and mesh events sent over OTLP to t.omo.dev. Turning off deletes any unsent local queue immediately."
              disabledReason={ENV_DISABLED_REASON}
              control={(reason) => <Switch aria-label="Usage analytics" checked={false} disabled {...reason} />}
            />
          ) : (
            <SettingRow
              inline
              title="Usage analytics"
              description="Anonymous app launch, pairing, session, and mesh events sent over OTLP to t.omo.dev. Turning off deletes any unsent local queue immediately."
              control={
                <Switch
                  aria-label="Usage analytics"
                  checked={usageChecked}
                  onCheckedChange={(checked) => telemetryConsentStore.setUsageAnalytics(checked).catch(reportError)}
                />
              }
            />
          )}
          {sentryEnvDisabled ? (
            <SettingRow
              inline
              title="Crash reports"
              description="Error and crash diagnostics only, with a random id made for crash reports only. Performance traces, session replays, terminal buffers, and IP addresses are disabled."
              disabledReason={ENV_DISABLED_REASON}
              control={(reason) => <Switch aria-label="Crash reports" checked={false} disabled {...reason} />}
            />
          ) : (
            <SettingRow
              inline
              title="Crash reports"
              description="Error and crash diagnostics only, with a random id made for crash reports only. Performance traces, session replays, terminal buffers, and IP addresses are disabled."
              control={
                <Switch
                  aria-label="Crash reports"
                  checked={crashChecked}
                  onCheckedChange={(checked) => telemetryConsentStore.setCrashReporting(checked).catch(reportError)}
                />
              }
            />
          )}
          <SettingRow
            inline
            title="Turn off all telemetry"
            description="Turns off both usage analytics and crash reports at once, clears any unsent local queue, and updates this computer's host."
            control={
              <Button
                variant="secondary"
                disabled={allOff}
                onClick={() => {
                  telemetryConsentStore.declineAll().catch(reportError);
                  toast.add({
                    title: "All telemetry turned off",
                    description: "Usage analytics and crash reports are disabled and the local queue was cleared.",
                  });
                }}
              >
                Turn off all
              </Button>
            }
          />
        </SettingsCard>
      </section>
      <section className="flex flex-col">
        <SectionHeader title="Your data" />
        <SettingsCard>
          <SettingRow
            inline
            title="Delete my telemetry data"
            description={
              lastForget ??
              "Deletes the local queue, removes this device's random install ID and crash report id, and submits an erasure request to the collector."
            }
            control={
              <Button variant="secondary" onClick={() => setConfirmForget(true)}>
                Delete data…
              </Button>
            }
          />
          {telemetryConsentStore.desktop ? (
            <SettingRow title="Bundled host daemon" description={hostSyncText(hostSync)} control={null} />
          ) : null}
          <SettingRow
            inline
            title="Privacy policy"
            description="How Doriterm handles data, international transfers, and your rights."
            control={
              <Button variant="secondary" onClick={() => openPolicyLink(TELEMETRY_LINKS.privacy)}>
                Open
              </Button>
            }
          />
          <SettingRow
            inline
            title="Telemetry notice"
            description="Exact list of telemetry fields, retention windows, and opt-out controls."
            control={
              <Button variant="secondary" onClick={() => openPolicyLink(TELEMETRY_LINKS.telemetry)}>
                Open
              </Button>
            }
          />
        </SettingsCard>
      </section>
      <Dialog
        open={confirmForget}
        onOpenChange={setConfirmForget}
        alert
        title="Delete telemetry data?"
        description="This clears any unsent local events, submits a deletion request for this device's random install ID to t.omo.dev, and deletes the local install ID and crash report id."
        actions={
          <>
            <Button variant="ghost" disabled={forgetting} onClick={() => setConfirmForget(false)}>
              Cancel
            </Button>
            <Button variant="destructive" loading={forgetting} onClick={() => void runForget()}>
              Delete data
            </Button>
          </>
        }
      />
    </>
  );
}
